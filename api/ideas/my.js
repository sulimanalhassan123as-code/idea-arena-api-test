const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

module.exports = async (req, res) => {
  const user = getAuthUser(req);
  if (!user) return res.status(401).json({ error: 'Not authenticated' });
  
  try {
    const pool = getPool();
    const result = await pool.query(
      `SELECT id, category, problem, solution, ai_score, ai_detection, detection_confidence,
              originality, clarity, feasibility, income_potential, status, points_awarded, cash_awarded,
              submitted_at, reviewed_at
       FROM arena_ideas WHERE user_id = $1 ORDER BY submitted_at DESC`,
      [user.id]
    );
    
    res.json(result.rows.map(r => ({
      id: r.id, category: r.category, problem: r.problem, solution: r.solution,
      aiScore: r.ai_score, aiDetection: r.ai_detection, detectionConfidence: r.detection_confidence,
      originality: r.originality, clarity: r.clarity, feasibility: r.feasibility,
      incomePotential: r.income_potential, status: r.status,
      pointsAwarded: r.points_awarded, cashAwarded: parseFloat(r.cash_awarded),
      submittedAt: r.submitted_at, reviewedAt: r.reviewed_at,
    })));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
};
