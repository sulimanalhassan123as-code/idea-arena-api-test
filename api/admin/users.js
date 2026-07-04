const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

module.exports = async (req, res) => {
  const admin = getAuthUser(req);
  if (!admin || admin.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  
  try {
    const pool = getPool();
    const result = await pool.query(
      `SELECT id, name, whatsapp, momo, rank, points, cash_balance, lifetime_earned,
              status, offenses, suspended_until, ip_address, device_info, created_at,
              (SELECT COUNT(*) FROM arena_ideas WHERE user_id = arena_users.id) as idea_count
       FROM arena_users ORDER BY created_at DESC`
    );
    
    res.json(result.rows.map(u => ({
      id: u.id, name: u.name, whatsapp: u.whatsapp, momo: u.momo,
      rank: u.rank, points: u.points, cashBalance: parseFloat(u.cash_balance),
      lifetimeEarned: parseFloat(u.lifetime_earned), status: u.status,
      offenses: u.offenses, suspendedUntil: u.suspended_until,
      ipAddress: u.ip_address, deviceInfo: u.device_info,
      ideaCount: parseInt(u.idea_count), joined: u.created_at,
    })));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
};
