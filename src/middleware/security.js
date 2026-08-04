// Security middleware — device fingerprinting, IP tracking, rate limiting, duplicate detection
const rateLimit = require('express-rate-limit');

// Rate limiting — prevent spam submissions
const submitLimiter = rateLimit({
  windowMs: 60 * 1000, // 1 minute
  max: 2, // max 2 submissions per minute per IP
  message: { error: 'Too many submissions. Slow down.' },
  standardHeaders: true,
});

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10, // max 10 auth attempts per 15 min
  message: { error: 'Too many login attempts. Try again later.' },
});

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
});

// Extract device fingerprint from request
function extractFingerprint(req) {
  const ua = req.headers['user-agent'] || 'unknown';
  const lang = req.headers['accept-language'] || 'unknown';
  const encoding = req.headers['accept-encoding'] || 'unknown';
  const ip = req.ip || req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
  
  // Create a simple hash from these headers
  // Frontend will also send additional fingerprint data (screen, timezone, canvas)
  const fpData = req.body._fp || {};
  
  const fingerprintStr = JSON.stringify({
    ua,
    lang,
    encoding,
    screen: fpData.screen || '',
    timezone: fpData.timezone || '',
    platform: fpData.platform || '',
    canvasHash: fpData.canvasHash || '',
  });
  
  // Simple hash function (not crypto-grade but sufficient for fingerprinting)
  let hash = 0;
  for (let i = 0; i < fingerprintStr.length; i++) {
    const char = fingerprintStr.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  
  return {
    hash: 'fp_' + Math.abs(hash).toString(36) + '_' + fpData.canvasHash?.slice(0, 8) || 'nocanvas',
    raw: { ua, lang, ip, ...fpData },
    ip,
  };
}

// Check for duplicate accounts (same fingerprint, Momo, or WhatsApp)
async function checkDuplicateAccount(pool, fingerprint, whatsapp, momo) {
  const result = await pool.query(
    'SELECT id, name, whatsapp, momo FROM test_arena_users WHERE fingerprint_hash = $1 OR whatsapp = $2 OR momo = $3',
    [fingerprint.hash, whatsapp, momo]
  );
  return result.rows.length > 0 ? result.rows[0] : null;
}

// JWT verification middleware
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (!token) return res.status(401).json({ error: 'No token provided' });
  
  const jwt = require('jsonwebtoken');
  jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
    if (err) return res.status(403).json({ error: 'Invalid or expired token' });
    req.user = decoded;
    next();
  });
}

// Admin JWT verification
function authenticateAdmin(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (!token) return res.status(401).json({ error: 'Admin access required' });
  
  const jwt = require('jsonwebtoken');
  jwt.verify(token, process.env.JWT_SECRET, (err, decoded) => {
    if (err) return res.status(403).json({ error: 'Invalid admin token' });
    if (decoded.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
    req.admin = decoded;
    next();
  });
}

// Check if user is suspended
async function checkSuspension(pool, userId) {
  const result = await pool.query(
    'SELECT status, suspended_until FROM test_arena_users WHERE id = $1',
    [userId]
  );
  
  if (result.rows.length === 0) return { suspended: true, reason: 'Account not found' };
  
  const user = result.rows[0];
  if (user.status === 'suspended') {
    if (user.suspended_until && new Date(user.suspended_until) > new Date()) {
      return {
        suspended: true,
        until: user.suspended_until,
        reason: 'Account suspended',
      };
    } else if (user.suspended_until && new Date(user.suspended_until) <= new Date()) {
      // Auto-unsuspend
      await pool.query('UPDATE test_arena_users SET status = $1, suspended_until = NULL WHERE id = $2', ['active', userId]);
      return { suspended: false };
    }
  }
  
  return { suspended: false };
}

// Check daily submission limit
async function checkDailyLimit(pool, userId) {
  const today = new Date().toISOString().split('T')[0];
  const result = await pool.query(
    'SELECT submissions_today, last_submission_date, max_submissions_daily, rank FROM test_arena_users WHERE id = $1',
    [userId]
  );
  
  if (result.rows.length === 0) return { allowed: false, reason: 'User not found' };
  
  const user = result.rows[0];
  
  // Reset daily counter if it's a new day
  if (user.last_submission_date !== today) {
    await pool.query(
      'UPDATE test_arena_users SET submissions_today = 0, last_submission_date = $1 WHERE id = $2',
      [today, userId]
    );
    user.submissions_today = 0;
  }
  
  // Rank-based limits
  const rankLimits = { Bronze: 5, Silver: 7, Gold: 10, Diamond: 15 };
  const limit = rankLimits[user.rank] || 5;
  
  if (user.submissions_today >= limit) {
    return { allowed: false, reason: 'Daily limit reached', limit, used: user.submissions_today };
  }
  
  return { allowed: true, remaining: limit - user.submissions_today, limit };
}

module.exports = {
  submitLimiter,
  authLimiter,
  apiLimiter,
  extractFingerprint,
  checkDuplicateAccount,
  authenticateToken,
  authenticateAdmin,
  checkSuspension,
  checkDailyLimit,
};
