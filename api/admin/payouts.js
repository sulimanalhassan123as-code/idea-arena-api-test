const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

module.exports = async (req, res) => {
  const admin = getAuthUser(req);
  if (!admin || admin.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  
  try {
    const pool = getPool();
    const { status } = req.query;
    const filter = status ? 'WHERE p.status = $1' : '';
    const params = status ? [status] : [];
    
    const result = await pool.query(
      `SELECT p.*, u.name as user_name, u.whatsapp as user_whatsapp
       FROM arena_payouts p JOIN arena_users u ON p.user_id = u.id
       ${filter} ORDER BY p.requested_at DESC`,
      params
    );
    
    res.json(result.rows.map(p => ({
      id: p.id, userId: p.user_id, userName: p.user_name, userWhatsapp: p.user_whatsapp,
      amount: parseFloat(p.amount), momoNumber: p.momo_number, network: p.network,
      status: p.status, requestedAt: p.requested_at, paidAt: p.paid_at,
    })));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
};
