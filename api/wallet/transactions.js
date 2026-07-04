const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

module.exports = async (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Not authenticated' });
  
  try {
    const pool = getPool();
    const result = await pool.query(
      'SELECT * FROM arena_transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50',
      [user.id]
    );
    res.json(result.rows.map(t => ({
      id: t.id, type: t.type, description: t.description,
      amount: parseFloat(t.amount), points: t.points,
      status: t.status, date: t.created_at,
    })));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
};
