const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

module.exports = async (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Not authenticated' });
  
  try {
    const pool = getPool();
    const result = await pool.query(
      'SELECT cash_balance, points, lifetime_earned, lifetime_cashout FROM arena_users WHERE id = $1',
      [user.id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    
    const u = result.rows[0];
    res.json({
      cashBalance: parseFloat(u.cash_balance), points: u.points,
      lifetimeEarned: parseFloat(u.lifetime_earned),
      lifetimeCashout: parseFloat(u.lifetime_cashout),
      withdrawThreshold: 20,
    });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
};
