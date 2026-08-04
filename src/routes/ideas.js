// Ideas routes — submit, list, AI detection + scoring
const express = require('express');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const { authenticateToken, submitLimiter, checkSuspension, checkDailyLimit } = require('../middleware/security');
const { detectAndScore } = require('../services/aiDetection');

const router = express.Router();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

// Submit idea
router.post('/submit', authenticateToken, submitLimiter, async (req, res) => {
  try {
    const { category, problem, solution, revenue, cost } = req.body;
    const userId = req.user.id;
    
    if (!category || !problem || !solution || !revenue || !cost) {
      return res.status(400).json({ error: 'All fields are required' });
    }
    
    if (problem.length < 20 || solution.length < 20 || revenue.length < 10) {
      return res.status(400).json({ error: 'Please provide more detail in your answers' });
    }
    
    // Check suspension
    const suspension = await checkSuspension(pool, userId);
    if (suspension.suspended) {
      return res.status(403).json({ 
        error: `Account suspended until ${suspension.until || 'further notice'}`,
        suspended: true,
      });
    }
    
    // Check daily limit
    const limitCheck = await checkDailyLimit(pool, userId);
    if (!limitCheck.allowed) {
      return res.status(429).json({ error: limitCheck.reason, limit: limitCheck.limit, used: limitCheck.used });
    }
    
    // Run AI detection + scoring
    const detection = await detectAndScore(problem, solution, revenue, cost);
    
    // Determine status
    let status = 'pending';
    let aiDetectionLabel = 'human';
    
    if (detection.isAi) {
      status = 'flagged';
      aiDetectionLabel = 'ai';
      
      // Auto-suspend on AI detection
      const suspensionHours = 1; // First offense = 1 hour
      const suspendedUntil = new Date(Date.now() + suspensionHours * 60 * 60 * 1000);
      
      // Increment offenses and suspend
      await pool.query(
        'UPDATE test_arena_users SET offenses = offenses + 1, status = $1, suspended_until = $2 WHERE id = $3',
        ['suspended', suspendedUntil, userId]
      );
    }
    
    // Save idea
    const result = await pool.query(
      `INSERT INTO test_arena_ideas 
       (user_id, category, problem, solution, revenue, cost, ai_score, ai_detection, detection_confidence, 
        originality, clarity, feasibility, income_potential, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) 
       RETURNING id, status, ai_score, ai_detection, detection_confidence`,
      [userId, category, problem, solution, revenue, cost,
       detection.scores.overall_score, aiDetectionLabel, detection.confidence,
       detection.scores.originality, detection.scores.clarity, detection.scores.feasibility, detection.scores.income_potential,
       status]
    );
    
    // Increment daily submission count
    await pool.query(
      'UPDATE test_arena_users SET submissions_today = submissions_today + 1, last_submission_date = CURRENT_DATE WHERE id = $1',
      [userId]
    );
    
    const idea = result.rows[0];
    
    res.json({
      id: idea.id,
      status: idea.status,
      aiScore: idea.ai_score,
      aiDetection: idea.ai_detection,
      detectionConfidence: idea.detection_confidence,
      isAi: detection.isAi,
      confidence: detection.confidence,
      reasons: detection.reasons,
      scores: detection.scores,
      suspended: detection.isAi,
      suspensionHours: detection.isAi ? 1 : 0,
    });
  } catch (err) {
    console.error('Submit error:', err.message);
    res.status(500).json({ error: 'Server error during submission' });
  }
});

// Get user's ideas
router.get('/my', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, category, problem, solution, ai_score, ai_detection, detection_confidence,
              originality, clarity, feasibility, income_potential, status, points_awarded, cash_awarded,
              submitted_at, reviewed_at
       FROM test_arena_ideas WHERE user_id = $1 ORDER BY submitted_at DESC`,
      [req.user.id]
    );
    
    res.json(result.rows.map(r => ({
      id: r.id,
      category: r.category,
      problem: r.problem,
      solution: r.solution,
      aiScore: r.ai_score,
      aiDetection: r.ai_detection,
      detectionConfidence: r.detection_confidence,
      originality: r.originality,
      clarity: r.clarity,
      feasibility: r.feasibility,
      incomePotential: r.income_potential,
      status: r.status,
      pointsAwarded: r.points_awarded,
      cashAwarded: parseFloat(r.cash_awarded),
      submittedAt: r.submitted_at,
      reviewedAt: r.reviewed_at,
    })));
  } catch (err) {
    console.error('Get ideas error:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get reward tiers
router.get('/tiers', async (req, res) => {
  try {
    const result = await pool.query('SELECT * FROM test_arena_reward_tiers ORDER BY sort_order');
    res.json(result.rows.map(t => ({
      id: t.id,
      label: t.label,
      minScore: t.min_score,
      points: t.points,
      cash: parseFloat(t.cash),
      icon: t.icon,
      color: t.color,
    })));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
