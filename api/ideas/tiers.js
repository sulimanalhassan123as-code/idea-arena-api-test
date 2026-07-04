const { getPool } = require('../_lib/db');

module.exports = async (req, res) => {
  try {
    const pool = getPool();
    const result = await pool.query('SELECT * FROM arena_reward_tiers ORDER BY sort_order');
    res.json(result.rows.map(t => ({
      id: t.id, label: t.label, minScore: t.min_score,
      points: t.points, cash: parseFloat(t.cash),
      icon: t.icon, color: t.color,
    })));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
};
