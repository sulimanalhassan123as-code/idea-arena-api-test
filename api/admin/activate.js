const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  
  const admin = getAuthUser(req);
  if (!admin || admin.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  
  try {
    const { userId } = req.body;
    const pool = getPool();
    await pool.query('UPDATE arena_users SET status = $1, suspended_until = NULL WHERE id = $2', ['active', userId]);
    res.json({ success: true, message: 'User activated' });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
};
