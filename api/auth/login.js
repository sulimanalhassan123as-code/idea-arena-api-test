const { getPool } = require('../_lib/db');
const { signToken, comparePassword, extractFingerprint } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  
  try {
    const { identifier, password } = req.body;
    if (!identifier || !password) return res.status(400).json({ error: 'Phone number and password required' });
    
    const pool = getPool();
    const result = await pool.query(
      'SELECT * FROM arena_users WHERE whatsapp = $1 OR momo = $1', [identifier]
    );
    
    if (result.rows.length === 0) return res.status(401).json({ error: 'Account not found. Please sign up.' });
    
    const user = result.rows[0];
    
    if (user.status === 'suspended' && user.suspended_until && new Date(user.suspended_until) > new Date()) {
      return res.status(403).json({ error: `Account suspended until ${new Date(user.suspended_until).toLocaleString()}` });
    }
    if (user.status === 'suspended' && user.suspended_until && new Date(user.suspended_until) <= new Date()) {
      await pool.query('UPDATE arena_users SET status = $1, suspended_until = NULL WHERE id = $2', ['active', user.id]);
      user.status = 'active';
    }
    
    if (!comparePassword(password, user.password_hash)) {
      return res.status(401).json({ error: 'Wrong password' });
    }
    
    const fp = extractFingerprint(req);
    await pool.query('UPDATE arena_users SET ip_address = $1, updated_at = NOW() WHERE id = $2', [fp.ip, user.id]);
    
    const token = signToken({ id: user.id, name: user.name, role: 'user' });
    
    res.json({
      token,
      user: {
        id: user.id, name: user.name, whatsapp: user.whatsapp, momo: user.momo,
        rank: user.rank, xp: user.xp, points: user.points,
        cashBalance: parseFloat(user.cash_balance),
        lifetimeEarned: parseFloat(user.lifetime_earned),
        lifetimeCashout: parseFloat(user.lifetime_cashout),
        status: user.status,
      },
    });
  } catch (err) {
    console.error('Login error:', err.message);
    res.status(500).json({ error: 'Server error during login' });
  }
};
