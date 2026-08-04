// Auth routes — signup, login with fingerprint + duplicate detection
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const { extractFingerprint, checkDuplicateAccount, authLimiter } = require('../middleware/security');

const router = express.Router();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

// Signup
router.post('/signup', authLimiter, async (req, res) => {
  try {
    const { name, whatsapp, momo, password, _fp } = req.body;
    
    if (!name || !whatsapp || !momo || !password) {
      return res.status(400).json({ error: 'All fields are required' });
    }
    
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    
    // Extract device fingerprint
    const fp = extractFingerprint(req);
    
    // Check for duplicate account (same fingerprint, WhatsApp, or Momo)
    const duplicate = await checkDuplicateAccount(pool, fp, whatsapp, momo);
    if (duplicate) {
      // Don't tell them exactly what matched — just say account exists
      return res.status(409).json({ 
        error: 'An account already exists with your details. Please login instead.',
      });
    }
    
    // Hash password
    const passwordHash = bcrypt.hashSync(password, 10);
    
    // Create user
    const result = await pool.query(
      `INSERT INTO test_arena_users (name, whatsapp, momo, password_hash, fingerprint_hash, device_info, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, name, whatsapp, momo, rank, xp, points, cash_balance, status`,
      [name, whatsapp, momo, passwordHash, fp.hash, JSON.stringify(fp.raw), fp.ip]
    );
    
    const user = result.rows[0];
    
    // Generate JWT
    const token = jwt.sign(
      { id: user.id, name: user.name, role: 'user' },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );
    
    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        whatsapp: user.whatsapp,
        momo: user.momo,
        rank: user.rank,
        xp: user.xp,
        points: user.points,
        cashBalance: parseFloat(user.cash_balance),
        status: user.status,
      },
    });
  } catch (err) {
    console.error('Signup error:', err.message);
    if (err.code === '23505') {
      res.status(409).json({ error: 'Account already exists with these details' });
    } else {
      res.status(500).json({ error: 'Server error during signup' });
    }
  }
});

// Login
router.post('/login', authLimiter, async (req, res) => {
  try {
    const { identifier, password } = req.body; // identifier = whatsapp or momo
    
    if (!identifier || !password) {
      return res.status(400).json({ error: 'Phone number and password required' });
    }
    
    const result = await pool.query(
      'SELECT * FROM test_arena_users WHERE whatsapp = $1 OR momo = $1',
      [identifier]
    );
    
    if (result.rows.length === 0) {
      return res.status(401).json({ error: 'Account not found. Please sign up.' });
    }
    
    const user = result.rows[0];
    
    // Check suspension
    if (user.status === 'suspended' && user.suspended_until && new Date(user.suspended_until) > new Date()) {
      return res.status(403).json({ 
        error: `Account suspended until ${new Date(user.suspended_until).toLocaleString()}`,
        suspendedUntil: user.suspended_until,
      });
    }
    
    // Auto-unsuspend if time passed
    if (user.status === 'suspended' && user.suspended_until && new Date(user.suspended_until) <= new Date()) {
      await pool.query('UPDATE test_arena_users SET status = $1, suspended_until = NULL WHERE id = $2', ['active', user.id]);
      user.status = 'active';
    }
    
    // Verify password
    if (!bcrypt.compareSync(password, user.password_hash)) {
      return res.status(401).json({ error: 'Wrong password' });
    }
    
    // Update IP and device on login
    const fp = extractFingerprint(req);
    await pool.query(
      'UPDATE test_arena_users SET ip_address = $1, updated_at = NOW() WHERE id = $2',
      [fp.ip, user.id]
    );
    
    const token = jwt.sign(
      { id: user.id, name: user.name, role: 'user' },
      process.env.JWT_SECRET,
      { expiresIn: '7d' }
    );
    
    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        whatsapp: user.whatsapp,
        momo: user.momo,
        rank: user.rank,
        xp: user.xp,
        points: user.points,
        cashBalance: parseFloat(user.cash_balance),
        lifetimeEarned: parseFloat(user.lifetime_earned),
        lifetimeCashout: parseFloat(user.lifetime_cashout),
        status: user.status,
        maxSubmissionsDaily: user.max_submissions_daily,
      },
    });
  } catch (err) {
    console.error('Login error:', err.message);
    res.status(500).json({ error: 'Server error during login' });
  }
});

// Get current user profile
router.get('/me', async (req, res) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (!token) return res.status(401).json({ error: 'No token' });
  
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    const result = await pool.query(
      'SELECT id, name, whatsapp, momo, rank, xp, points, cash_balance, lifetime_earned, lifetime_cashout, status, max_submissions_daily FROM test_arena_users WHERE id = $1',
      [decoded.id]
    );
    
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    
    const u = result.rows[0];
    res.json({
      id: u.id,
      name: u.name,
      whatsapp: u.whatsapp,
      momo: u.momo,
      rank: u.rank,
      xp: u.xp,
      points: u.points,
      cashBalance: parseFloat(u.cash_balance),
      lifetimeEarned: parseFloat(u.lifetime_earned),
      lifetimeCashout: parseFloat(u.lifetime_cashout),
      status: u.status,
      maxSubmissionsDaily: u.max_submissions_daily,
    });
  } catch (err) {
    res.status(403).json({ error: 'Invalid token' });
  }
});

module.exports = router;
