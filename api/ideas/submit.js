const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');
const { detectAndScore } = require('../_lib/ai');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  
  const authUser = getAuthUser(req);
  if (!authUser) return res.status(401).json({ error: 'Not authenticated' });
  
  try {
    const { category, problem, solution, revenue, cost } = req.body;
    if (!category || !problem || !solution || !revenue || !cost) {
      return res.status(400).json({ error: 'All fields are required' });
    }
    if (problem.length < 20 || solution.length < 20) {
      return res.status(400).json({ error: 'Please provide more detail' });
    }
    
    const pool = getPool();
    const userId = authUser.id;
    
    // Check suspension
    const userResult = await pool.query('SELECT status, suspended_until, submissions_today, last_submission_date, rank FROM arena_users WHERE id = $1', [userId]);
    if (userResult.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    
    const dbUser = userResult.rows[0];
    if (dbUser.status === 'suspended' && dbUser.suspended_until && new Date(dbUser.suspended_until) > new Date()) {
      return res.status(403).json({ error: `Account suspended until ${new Date(dbUser.suspended_until).toLocaleString()}` });
    }
    
    // Check daily limit
    const today = new Date().toISOString().split('T')[0];
    let submissionsToday = dbUser.submissions_today;
    if (dbUser.last_submission_date !== today) {
      await pool.query('UPDATE arena_users SET submissions_today = 0, last_submission_date = $1 WHERE id = $2', [today, userId]);
      submissionsToday = 0;
    }
    const rankLimits = { Bronze: 5, Silver: 7, Gold: 10, Diamond: 15 };
    const limit = rankLimits[dbUser.rank] || 5;
    if (submissionsToday >= limit) {
      return res.status(429).json({ error: 'Daily limit reached', limit, used: submissionsToday });
    }
    
    // AI detection
    const detection = await detectAndScore(problem, solution, revenue, cost);
    
    let status = 'pending';
    let aiLabel = 'human';
    if (detection.isAi) {
      status = 'flagged';
      aiLabel = 'ai';
      const suspendedUntil = new Date(Date.now() + 60 * 60 * 1000);
      await pool.query('UPDATE arena_users SET offenses = offenses + 1, status = $1, suspended_until = $2 WHERE id = $3', ['suspended', suspendedUntil, userId]);
    }
    
    const result = await pool.query(
      `INSERT INTO arena_ideas (user_id, category, problem, solution, revenue, cost, ai_score, ai_detection, detection_confidence, originality, clarity, feasibility, income_potential, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id, status`,
      [userId, category, problem, solution, revenue, cost,
       detection.scores.overall_score, aiLabel, detection.confidence,
       detection.scores.originality, detection.scores.clarity, detection.scores.feasibility, detection.scores.income_potential, status]
    );
    
    await pool.query('UPDATE arena_users SET submissions_today = submissions_today + 1, last_submission_date = CURRENT_DATE WHERE id = $1', [userId]);
    
    res.json({
      id: result.rows[0].id, status: result.rows[0].status,
      isAi: detection.isAi, confidence: detection.confidence,
      reasons: detection.reasons, scores: detection.scores,
      suspended: detection.isAi, suspensionHours: detection.isAi ? 1 : 0,
    });
  } catch (err) {
    console.error('Submit error:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
};
