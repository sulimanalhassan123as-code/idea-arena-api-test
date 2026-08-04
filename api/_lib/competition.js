// _lib/competition.js — helper to auto-log competition scores
const { getPool } = require('./db');

async function logCompetitionScore(userId, eventType, points, description) {
  try {
    const pool = getPool();
    // Find active competitions where the user is participating
    const comps = await pool.query(`
      SELECT c.id FROM test_arena_competitions c
      JOIN test_arena_competition_entries e ON e.competition_id = c.id
      WHERE e.user_id = $1 AND c.is_active = TRUE
        AND NOW() >= c.start_date AND NOW() <= c.end_date
    `, [userId]);

    for (const comp of comps.rows) {
      await pool.query(
        'INSERT INTO test_arena_competition_scores (competition_id, user_id, event_type, points, description) VALUES ($1, $2, $3, $4, $5)',
        [comp.id, userId, eventType, points, description || eventType]
      );
    }
  } catch (err) {
    console.error('[competition] logScore error:', err.message);
  }
}

module.exports = { logCompetitionScore };
