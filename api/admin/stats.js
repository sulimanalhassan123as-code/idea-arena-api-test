const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

module.exports = async (req, res) => {
  const admin = getAuthUser(req);
  if (!admin || admin.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  
  try {
    const pool = getPool();
    const [users, ideas, pending, payouts, flagged, suspended, paidOut, activeToday] = await Promise.all([
      pool.query('SELECT COUNT(*) as count FROM arena_users'),
      pool.query('SELECT COUNT(*) as count FROM arena_ideas'),
      pool.query("SELECT COUNT(*) as count FROM arena_ideas WHERE status = 'pending'"),
      pool.query("SELECT COUNT(*) as count, COALESCE(SUM(amount), 0) as total FROM arena_payouts WHERE status = 'pending'"),
      pool.query("SELECT COUNT(*) as count FROM arena_ideas WHERE ai_detection = 'ai'"),
      pool.query("SELECT COUNT(*) as count FROM arena_users WHERE status = 'suspended'"),
      pool.query("SELECT COALESCE(SUM(amount), 0) as total FROM arena_payouts WHERE status = 'paid'"),
      pool.query("SELECT COUNT(*) as count FROM arena_users WHERE updated_at > NOW() - INTERVAL '24 hours'"),
    ]);
    
    res.json({
      totalUsers: parseInt(users.rows[0].count),
      activeToday: parseInt(activeToday.rows[0].count),
      totalIdeas: parseInt(ideas.rows[0].count),
      pendingReviews: parseInt(pending.rows[0].count),
      pendingPayouts: parseInt(payouts.rows[0].count),
      pendingPayoutsTotal: parseFloat(payouts.rows[0].total),
      flaggedAiContent: parseInt(flagged.rows[0].count),
      activeSuspensions: parseInt(suspended.rows[0].count),
      totalPaidOut: parseFloat(paidOut.rows[0].total),
    });
  } catch (err) {
    console.error('Stats error:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
};
