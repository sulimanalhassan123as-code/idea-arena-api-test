// Admin routes — login, dashboard, review, users, payouts
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const { authenticateAdmin, authLimiter } = require('../middleware/security');

const router = express.Router();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

// Admin login
router.post('/login', authLimiter, async (req, res) => {
  try {
    const { username, password } = req.body;
    
    if (!username || !password) return res.status(400).json({ error: 'Credentials required' });
    
    const result = await pool.query('SELECT * FROM test_arena_admins WHERE username = $1', [username]);
    
    if (result.rows.length === 0) return res.status(401).json({ error: 'Invalid credentials' });
    
    const admin = result.rows[0];
    if (!bcrypt.compareSync(password, admin.password_hash)) {
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    
    const token = jwt.sign(
      { id: admin.id, username: admin.username, role: 'admin' },
      process.env.JWT_SECRET,
      { expiresIn: '24h' }
    );
    
    res.json({ token, username: admin.username });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Dashboard stats
router.get('/stats', authenticateAdmin, async (req, res) => {
  try {
    const [users, ideas, pending, payouts, flagged, suspended, paidOut] = await Promise.all([
      pool.query('SELECT COUNT(*) as count FROM test_arena_users'),
      pool.query('SELECT COUNT(*) as count FROM test_arena_ideas'),
      pool.query("SELECT COUNT(*) as count FROM test_arena_ideas WHERE status = 'pending'"),
      pool.query("SELECT COUNT(*) as count, COALESCE(SUM(amount), 0) as total FROM test_arena_payouts WHERE status = 'pending'"),
      pool.query("SELECT COUNT(*) as count FROM test_arena_ideas WHERE ai_detection = 'ai'"),
      pool.query("SELECT COUNT(*) as count FROM test_arena_users WHERE status = 'suspended'"),
      pool.query("SELECT COALESCE(SUM(amount), 0) as total FROM test_arena_payouts WHERE status = 'paid'"),
    ]);
    
    const activeToday = await pool.query(
      "SELECT COUNT(*) as count FROM test_arena_users WHERE updated_at > NOW() - INTERVAL '24 hours'"
    );
    
    res.json({
      totalUsers: parseInt(users.rows[0].count),
      activeToday: parseInt(activeToday.rows[0].count),
      totalIdeas: parseInt(ideas.rows[0].count),
      pendingReviews: parseInt(pending.rows[0].count),
      pendingPayouts: parseInt(payouts.rows[0].count),
      pendingPayoutsTotal: parseFloat(payouts.rows[0].total),
      flaggedAiContent: parseInt(flagged.rows[0].count),
      activeSuspensions: parseInt(suspended.rows[0].count),
      totalPaidOut: parseFloat(paidOut.rows[0].total),
    });
  } catch (err) {
    console.error('Admin stats error:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

// Get pending ideas for review
router.get('/ideas/pending', authenticateAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT i.*, u.name as user_name, u.whatsapp as user_whatsapp
       FROM test_arena_ideas i
       JOIN test_arena_users u ON i.user_id = u.id
       WHERE i.status IN ('pending', 'flagged')
       ORDER BY i.submitted_at DESC`
    );
    
    res.json(result.rows.map(r => ({
      id: r.id,
      userId: r.user_id,
      userName: r.user_name,
      userWhatsapp: r.user_whatsapp,
      category: r.category,
      problem: r.problem,
      solution: r.solution,
      revenue: r.revenue,
      cost: r.cost,
      aiScore: r.ai_score,
      aiDetection: r.ai_detection,
      detectionConfidence: r.detection_confidence,
      status: r.status,
      submittedAt: r.submitted_at,
    })));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Approve idea with reward
router.post('/ideas/:id/approve', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { points, cash } = req.body;
    
    // Update idea
    const ideaResult = await pool.query(
      `UPDATE test_arena_ideas 
       SET status = 'approved', points_awarded = $1, cash_awarded = $2, reviewed_at = NOW(), reviewed_by = $3
       WHERE id = $4 RETURNING user_id`,
      [points, cash, req.admin.username, id]
    );
    
    if (ideaResult.rows.length === 0) return res.status(404).json({ error: 'Idea not found' });
    
    const userId = ideaResult.rows[0].user_id;
    
    // Update user: add points, cash, XP, lifetime earnings
    await pool.query(
      `UPDATE test_arena_users 
       SET points = points + $1, 
           cash_balance = cash_balance + $2, 
           lifetime_earned = lifetime_earned + $2,
           xp = xp + $1
       WHERE id = $3`,
      [points, cash, userId]
    );
    
    // Create transaction
    await pool.query(
      `INSERT INTO test_arena_transactions (user_id, type, description, amount, points, status)
       VALUES ($1, 'earn', $2, $3, $4, 'paid')`,
      [userId, 'Idea approved reward', cash, points]
    );
    
    // Update rank based on XP
    await updateRank(pool, userId);
    
    res.json({ success: true, message: `Idea approved! ${points} points + GH₵${cash} awarded` });
  } catch (err) {
    console.error('Approve error:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

// Reject idea
router.post('/ideas/:id/reject', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    
    await pool.query(
      `UPDATE test_arena_ideas SET status = 'rejected', reviewed_at = NOW(), reviewed_by = $1 WHERE id = $2`,
      [req.admin.username, id]
    );
    
    res.json({ success: true, message: 'Idea rejected' });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Get all users
router.get('/users', authenticateAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT id, name, whatsapp, momo, rank, points, cash_balance, lifetime_earned, 
              status, offenses, suspended_until, ip_address, device_info, created_at,
              (SELECT COUNT(*) FROM test_arena_ideas WHERE user_id = test_arena_users.id) as idea_count
       FROM test_arena_users ORDER BY created_at DESC`
    );
    
    res.json(result.rows.map(u => ({
      id: u.id,
      name: u.name,
      whatsapp: u.whatsapp,
      momo: u.momo,
      rank: u.rank,
      points: u.points,
      cashBalance: parseFloat(u.cash_balance),
      lifetimeEarned: parseFloat(u.lifetime_earned),
      status: u.status,
      offenses: u.offenses,
      suspendedUntil: u.suspended_until,
      ipAddress: u.ip_address,
      deviceInfo: u.device_info,
      ideaCount: parseInt(u.idea_count),
      joined: u.created_at,
    })));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Suspend user
router.post('/users/:id/suspend', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { hours } = req.body; // optional custom hours
    
    const suspendHours = hours || 24;
    const until = new Date(Date.now() + suspendHours * 60 * 60 * 1000);
    
    await pool.query(
      'UPDATE test_arena_users SET status = $1, suspended_until = $2, offenses = offenses + 1 WHERE id = $3',
      ['suspended', until, id]
    );
    
    res.json({ success: true, message: `User suspended for ${suspendHours} hours`, suspendedUntil: until });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Activate user
router.post('/users/:id/activate', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    
    await pool.query(
      'UPDATE test_arena_users SET status = $1, suspended_until = NULL WHERE id = $2',
      ['active', id]
    );
    
    res.json({ success: true, message: 'User activated' });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Get payouts
router.get('/payouts', authenticateAdmin, async (req, res) => {
  try {
    const { status } = req.query;
    const filter = status ? 'WHERE p.status = $1' : '';
    const params = status ? [status] : [];
    
    const result = await pool.query(
      `SELECT p.*, u.name as user_name, u.whatsapp as user_whatsapp
       FROM test_arena_payouts p
       JOIN test_arena_users u ON p.user_id = u.id
       ${filter}
       ORDER BY p.requested_at DESC`,
      params
    );
    
    res.json(result.rows.map(p => ({
      id: p.id,
      userId: p.user_id,
      userName: p.user_name,
      userWhatsapp: p.user_whatsapp,
      amount: parseFloat(p.amount),
      momoNumber: p.momo_number,
      network: p.network,
      status: p.status,
      requestedAt: p.requested_at,
      paidAt: p.paid_at,
    })));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Mark payout as paid
router.post('/payouts/:id/mark-paid', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    
    // Update payout
    const payoutResult = await pool.query(
      'UPDATE test_arena_payouts SET status = $1, paid_at = NOW() WHERE id = $2 RETURNING user_id, amount, momo_number',
      ['paid', id]
    );
    
    if (payoutResult.rows.length === 0) return res.status(404).json({ error: 'Payout not found' });
    
    const payout = payoutResult.rows[0];
    const userId = payout.user_id;
    const amount = parseFloat(payout.amount);
    
    // Update user lifetime cashout
    await pool.query(
      'UPDATE test_arena_users SET lifetime_cashout = lifetime_cashout + $1 WHERE id = $2',
      [amount, userId]
    );
    
    // Update transaction status
    await pool.query(
      "UPDATE test_arena_transactions SET status = 'paid' WHERE user_id = $1 AND type = 'cashout' AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
      [userId]
    );
    
    res.json({ 
      success: true, 
      message: `Payout marked as paid! GH₵${amount} sent to ${payout.momo_number}. WhatsApp notification should be sent.`,
      userName: payout.user_name,
      amount,
      momoNumber: payout.momo_number,
    });
  } catch (err) {
    console.error('Mark paid error:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
});

// Batch mark all pending as paid
router.post('/payouts/mark-all-paid', authenticateAdmin, async (req, res) => {
  try {
    const pending = await pool.query("SELECT id FROM test_arena_payouts WHERE status = 'pending'");
    
    for (const p of pending.rows) {
      await pool.query('UPDATE test_arena_payouts SET status = $1, paid_at = NOW() WHERE id = $2', ['paid', p.id]);
      // Update each user
      const payoutInfo = await pool.query('SELECT user_id, amount FROM test_arena_payouts WHERE id = $1', [p.id]);
      if (payoutInfo.rows[0]) {
        await pool.query('UPDATE test_arena_users SET lifetime_cashout = lifetime_cashout + $1 WHERE id = $2', [payoutInfo.rows[0].amount, payoutInfo.rows[0].user_id]);
      }
    }
    
    res.json({ success: true, message: `${pending.rows.length} payouts marked as paid` });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Helper: update rank based on XP (respects manual rank_override)
async function updateRank(pool, userId) {
  const result = await pool.query('SELECT xp, rank, rank_override FROM test_arena_users WHERE id = $1', [userId]);
  if (result.rows.length === 0) return;
  
  const { xp, rank_override } = result.rows[0];
  
  // Don't override manually set ranks
  if (rank_override) return;
  
  let rank = 'Bronze';
  if (xp >= 10000) rank = 'Diamond';
  else if (xp >= 5000) rank = 'Gold';
  else if (xp >= 2000) rank = 'Silver';
  
  await pool.query('UPDATE test_arena_users SET rank = $1 WHERE id = $2', [rank, userId]);
}

module.exports = router;
