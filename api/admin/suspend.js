const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  
  const admin = getAuthUser(req);
  if (!admin || admin.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  
  try {
    const { userId, hours } = req.body;
    const suspendHours = hours || 24;
    const until = new Date(Date.now() + suspendHours * 60 * 60 * 1000);
    
    const pool = getPool();
    await pool.query('UPDATE arena_users SET status = $1, suspended_until = $2, offenses = offenses + 1 WHERE id = $3', ['suspended', until, userId]);
    res.json({ success: true, message: `User suspended for ${suspendHours}h`, suspendedUntil: until });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
};
