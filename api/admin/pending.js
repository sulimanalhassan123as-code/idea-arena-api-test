const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

module.exports = async (req, res) => {
  const admin = getAuthUser(req);
  if (!admin || admin.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  
  try {
    const pool = getPool();
    const result = await pool.query(
      `SELECT i.*, u.name as user_name, u.whatsapp as user_whatsapp
       FROM arena_ideas i JOIN arena_users u ON i.user_id = u.id
       WHERE i.status IN ('pending', 'flagged') ORDER BY i.submitted_at DESC`
    );
    
    res.json(result.rows.map(r => ({
      id: r.id, userId: r.user_id, userName: r.user_name, userWhatsapp: r.user_whatsapp,
      category: r.category, problem: r.problem, solution: r.solution,
      revenue: r.revenue, cost: r.cost, aiScore: r.ai_score,
      aiDetection: r.ai_detection, detectionConfidence: r.detection_confidence,
      status: r.status, submittedAt: r.submitted_at,
    })));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
};
