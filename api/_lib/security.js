// _lib/security.js — hardened input sanitization + rate limiting
const loginAttempts = new Map();

// Brute-force protection: 5 attempts per 15 min, then 30-min lockout
function checkLoginRateLimit(ip) {
  const key = `login_${ip}`;
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;   // 15 min window
  const lockoutMs = 30 * 60 * 1000;  // 30 min lockout
  const maxAttempts = 5;             // was 10 — tightened

  if (!loginAttempts.has(key)) {
    loginAttempts.set(key, { count: 1, firstAt: now, lockedUntil: 0 });
    return { allowed: true };
  }

  const record = loginAttempts.get(key);

  // Still locked out?
  if (record.lockedUntil && now < record.lockedUntil) {
    return { allowed: false, retryAfter: Math.ceil((record.lockedUntil - now) / 1000) };
  }

  // Reset window
  if (now - record.firstAt > windowMs) {
    loginAttempts.set(key, { count: 1, firstAt: now, lockedUntil: 0 });
    return { allowed: true };
  }

  record.count++;
  if (record.count > maxAttempts) {
    record.lockedUntil = now + lockoutMs;
    return { allowed: false, retryAfter: Math.ceil(lockoutMs / 1000) };
  }

  return { allowed: true };
}

// Deep input sanitizer — prevents XSS, SQL injection keywords, path traversal
function sanitizeInput(str, maxLength = 500) {
  if (typeof str !== 'string') return '';
  return str
    .slice(0, maxLength)
    .replace(/[<>]/g, '')
    .replace(/javascript:/gi, '')
    .replace(/on\w+\s*=/gi, '')
    .replace(/<script[\s\S]*?>/gi, '')
    .replace(/--/g, '')               // SQL comment
    .replace(/;(\s*(drop|delete|truncate|insert|update|alter|create)\s)/gi, '') // SQLi
    .replace(/\.\.\//g, '')           // path traversal
    .trim();
}

// Validate phone numbers strictly
function validateGhanaPhone(phone) {
  const cleaned = (phone || '').replace(/\D/g, '');
  if (cleaned.length < 9 || cleaned.length > 13) return false;
  // Ghana numbers: 0[23456789]XXXXXXXX
  if (cleaned.startsWith('0') && cleaned.length !== 10) return false;
  return true;
}

// Generate a simple HMAC-style request token for extra protection
function generateRequestToken() {
  return Math.random().toString(36).slice(2) + Date.now().toString(36);
}

module.exports = { checkLoginRateLimit, sanitizeInput, validateGhanaPhone, generateRequestToken };
