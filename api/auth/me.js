const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

module.exports = async (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Not authenticated' });
  
  try {
    const pool = getPool();
    const result = await pool.query(
      'SELECT id, name, whatsapp, momo, rank, xp, points, cash_balance, lifetime_earned, lifetime_cashout, status, max_submissions_daily FROM arena_users WHERE id = $1',
      [user.id]
    );
    
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    
    const u = result.rows[0];
    res.json({
      id: u.id, name: u.name, whatsapp: u.whatsapp, momo: u.momo,
      rank: u.rank, xp: u.xp, points: u.points,
      cashBalance: parseFloat(u.cash_balance),
      lifetimeEarned: parseFloat(u.lifetime_earned),
      lifetimeCashout: parseFloat(u.lifetime_cashout),
      status: u.status, maxSubmissionsDaily: u.max_submissions_daily,
    });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
};
