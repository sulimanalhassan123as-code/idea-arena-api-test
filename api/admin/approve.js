const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  
  const admin = getAuthUser(req);
  if (!admin || admin.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  
  try {
    const { id, points, cash } = req.body;
    if (!id || points === undefined || cash === undefined) {
      return res.status(400).json({ error: 'Idea ID, points, and cash required' });
    }
    
    const pool = getPool();
    const ideaResult = await pool.query(
      `UPDATE arena_ideas SET status = 'approved', points_awarded = $1, cash_awarded = $2, reviewed_at = NOW(), reviewed_by = $3 WHERE id = $4 RETURNING user_id`,
      [points, cash, admin.username, id]
    );
    
    if (ideaResult.rows.length === 0) return res.status(404).json({ error: 'Idea not found' });
    
    const userId = ideaResult.rows[0].user_id;
    await pool.query(
      `UPDATE arena_users SET points = points + $1, cash_balance = cash_balance + $2, lifetime_earned = lifetime_earned + $2, xp = xp + $1 WHERE id = $3`,
      [points, cash, userId]
    );
    
    await pool.query(
      `INSERT INTO arena_transactions (user_id, type, description, amount, points, status) VALUES ($1, 'earn', $2, $3, $4, 'paid')`,
      [userId, 'Idea approved reward', cash, points]
    );
    
    // Update rank
    const xpResult = await pool.query('SELECT xp FROM arena_users WHERE id = $1', [userId]);
    const xp = xpResult.rows[0]?.xp || 0;
    let rank = 'Bronze';
    if (xp >= 10000) rank = 'Diamond';
    else if (xp >= 5000) rank = 'Gold';
    else if (xp >= 2000) rank = 'Silver';
    await pool.query('UPDATE arena_users SET rank = $1 WHERE id = $2', [rank, userId]);
    
    res.json({ success: true, message: `Idea approved! ${points} pts + GH₵${cash} awarded`, rank });
  } catch (err) {
    console.error('Approve error:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
};
