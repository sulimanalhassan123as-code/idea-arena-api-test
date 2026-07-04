const { getPool } = require('../_lib/db');

module.exports = async (req, res) => {
  try {
    const pool = getPool();
    const result = await pool.query(
      `SELECT name, points, lifetime_earned, rank,
              (SELECT COUNT(*) FROM arena_ideas WHERE user_id = arena_users.id) as idea_count
       FROM arena_users WHERE status != 'suspended'
       ORDER BY lifetime_earned DESC LIMIT 50`
    );
    
    res.json(result.rows.map((u, i) => ({
      rank: i + 1, name: u.name, points: u.points,
      earnings: parseFloat(u.lifetime_earned), rankTier: u.rank,
      ideas: parseInt(u.idea_count),
    })));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
};
