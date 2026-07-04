const { getPool } = require('../_lib/db');
const { signToken, hashPassword, extractFingerprint } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  
  try {
    const { name, whatsapp, momo, password, _fp } = req.body;
    
    if (!name || !whatsapp || !momo || !password) {
      return res.status(400).json({ error: 'All fields are required' });
    }
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    
    const pool = getPool();
    const fp = extractFingerprint(req);
    
    // Check duplicate
    const dup = await pool.query(
      'SELECT id FROM arena_users WHERE fingerprint_hash = $1 OR whatsapp = $2 OR momo = $3',
      [fp.hash, whatsapp, momo]
    );
    if (dup.rows.length > 0) {
      return res.status(409).json({ error: 'An account already exists with your details. Please login instead.' });
    }
    
    const passwordHash = hashPassword(password);
    const result = await pool.query(
      `INSERT INTO arena_users (name, whatsapp, momo, password_hash, fingerprint_hash, device_info, ip_address)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, name, whatsapp, momo, rank, xp, points, cash_balance, status`,
      [name, whatsapp, momo, passwordHash, fp.hash, JSON.stringify(fp.raw), fp.ip]
    );
    
    const user = result.rows[0];
    const token = signToken({ id: user.id, name: user.name, role: 'user' });
    
    res.status(201).json({
      token,
      user: {
        id: user.id, name: user.name, whatsapp: user.whatsapp, momo: user.momo,
        rank: user.rank, xp: user.xp, points: user.points,
        cashBalance: parseFloat(user.cash_balance), status: user.status,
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
};
