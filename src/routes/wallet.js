// Wallet + Leaderboard routes
const express = require('express');
const { Pool } = require('pg');
const { authenticateToken } = require('../middleware/security');

const router = express.Router();
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

// Get wallet balance
router.get('/balance', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT cash_balance, points, lifetime_earned, lifetime_cashout FROM test_arena_users WHERE id = $1',
      [req.user.id]
    );
    
    if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    
    const u = result.rows[0];
    res.json({
      cashBalance: parseFloat(u.cash_balance),
      points: u.points,
      lifetimeEarned: parseFloat(u.lifetime_earned),
      lifetimeCashout: parseFloat(u.lifetime_cashout),
      withdrawThreshold: 20,
    });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Request withdrawal
router.post('/withdraw', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    
    // Get user balance
    const userResult = await pool.query(
      'SELECT cash_balance, momo, whatsapp, name FROM test_arena_users WHERE id = $1',
      [userId]
    );
    
    if (userResult.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    
    const user = userResult.rows[0];
    const balance = parseFloat(user.cash_balance);
    
    if (balance < 20) {
      return res.status(400).json({ error: `Minimum withdrawal is GH₵20. Your balance is GH₵${balance.toFixed(2)}` });
    }
    
    // Check if there's already a pending payout
    const existingPayout = await pool.query(
      'SELECT id FROM test_arena_payouts WHERE user_id = $1 AND status = $2',
      [userId, 'pending']
    );
    
    if (existingPayout.rows.length > 0) {
      return res.status(400).json({ error: 'You already have a pending withdrawal request' });
    }
    
    // Detect network from number
    const momoStr = user.momo.replace(/\s/g, '');
    let network = 'MTN';
    if (momoStr?.startsWith('020') || momoStr.startsWith('050')) network = 'MTN';
    else if (momoStr.startsWith('024') || momoStr.startsWith('054') || momoStr.startsWith('055')) network = 'MTN';
    else if (momoStr.startsWith('026') || momoStr.startsWith('056') || momoStr.startsWith('027') || momoStr.startsWith('057')) network = 'AirtelTigo';
    else if (momoStr.startsWith('025') || momoStr.startsWith('059')) network = 'Telecel';
    
    // Create payout request
    const payout = await pool.query(
      `INSERT INTO test_arena_payouts (user_id, amount, momo_number, network, status)
       VALUES ($1, $2, $3, $4, 'pending') RETURNING id, amount, requested_at`,
      [userId, balance, user.momo, network]
    );
    
    // Deduct from balance (held in escrow)
    await pool.query(
      'UPDATE test_arena_users SET cash_balance = 0 WHERE id = $1',
      [userId]
    );
    
    // Create transaction record
    await pool.query(
      `INSERT INTO test_arena_transactions (user_id, type, description, amount, points, status)
       VALUES ($1, 'cashout', $2, $3, 0, 'pending')`,
      [userId, `Withdrawal request to ${user.momo}`, -balance]
    );
    
    res.json({
      id: payout.rows[0].id,
      amount: parseFloat(payout.rows[0].amount),
      requestedAt: payout.rows[0].requested_at,
      momo: user.momo,
      network,
      message: 'Withdrawal requested! You will receive your money on your Momo within 24 hours. A WhatsApp confirmation will be sent.',
    });
  } catch (err) {
    console.error('Withdraw error:', err.message);
    res.status(500).json({ error: 'Server error during withdrawal' });
  }
});

// Get transactions
router.get('/transactions', authenticateToken, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT * FROM test_arena_transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50',
      [req.user.id]
    );
    
    res.json(result.rows.map(t => ({
      id: t.id,
      type: t.type,
      description: t.description,
      amount: parseFloat(t.amount),
      points: t.points,
      status: t.status,
      date: t.created_at,
    })));
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// Leaderboard
router.get('/leaderboard', async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT name, points, lifetime_earned, rank, 
              (SELECT COUNT(*) FROM test_arena_ideas WHERE user_id = test_arena_users.id) as idea_count
       FROM test_arena_users 
       WHERE status != 'suspended'
       ORDER BY lifetime_earned DESC 
       LIMIT 50`
    );
    
    const leaderboard = result.rows.map((u, i) => ({
      rank: i + 1,
      name: u.name,
      points: u.points,
      earnings: parseFloat(u.lifetime_earned),
      rankTier: u.rank,
      ideas: parseInt(u.idea_count),
    }));
    
    res.json(leaderboard);
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
