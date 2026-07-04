const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  
  const admin = getAuthUser(req);
  if (!admin || admin.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  
  try {
    const { id } = req.body;
    const pool = getPool();
    await pool.query(`UPDATE arena_ideas SET status = 'rejected', reviewed_at = NOW(), reviewed_by = $1 WHERE id = $2`, [admin.username, id]);
    res.json({ success: true, message: 'Idea rejected' });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
};
