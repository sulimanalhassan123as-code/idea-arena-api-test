const { getPool } = require('../_lib/db');
const { signToken, comparePassword, getAuthUser } = require('../_lib/auth');
const { applyCors } = require('../_lib/cors');
const { ensureAdsTable } = require('../_lib/ads');
const { ensureSchema } = require('../_lib/migrate');


// Send Telegram notification (must be awaited on serverless)
async function sendTelegramNotification(botToken, chatId, text) {
  if (!botToken || !chatId) return;
  try {
    const resp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' })
    });
    const data = await resp.json();
    if (!data.ok) console.error('Telegram error:', data.description);
  } catch (e) { console.error('Telegram send error:', e.message); }
}

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  const action = req.query.action;
  const method = req.method;

  // Auto-migrate DB schema on cold start (ensures rank_override column exists)
  const pool = getPool();
  await ensureSchema(pool).catch(() => {});
  await pool.query(`ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS welcome_bonus_claimed BOOLEAN DEFAULT FALSE`).catch(() => {});
  
  // Login (no auth required)
  if (action === 'login' && method === 'POST') {
    try {
      const { username, password } = req.body;
      if (!username || !password) return res.status(400).json({ error: 'Credentials required' });
      const pool = getPool();
      const result = await pool.query('SELECT * FROM test_arena_admins WHERE username = $1', [username]);
      if (result.rows.length === 0) return res.status(401).json({ error: 'Invalid credentials' });
      const admin = result.rows[0];
      if (!comparePassword(password, admin.password_hash)) return res.status(401).json({ error: 'Invalid credentials' });
      return res.json({ token: signToken({ id: admin.id, username: admin.username, role: 'admin' }, '24h'), username: admin.username });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }

  if (action === 'change-password' && method === 'POST') {
    try {
      const { username, currentPassword, newPassword } = req.body;
      if (!username || !currentPassword || !newPassword) return res.status(400).json({ error: 'All fields required' });
      if (newPassword.length < 4) return res.status(400).json({ error: 'New password too short (min 4 chars)' });
      const pool = getPool();
      const result = await pool.query('SELECT * FROM test_arena_admins WHERE username = $1', [username]);
      if (result.rows.length === 0) return res.status(401).json({ error: 'Invalid credentials' });
      const admin = result.rows[0];
      if (!comparePassword(currentPassword, admin.password_hash)) return res.status(401).json({ error: 'Current password is wrong' });
      const bcrypt = require('bcryptjs');
      const newHash = bcrypt.hashSync(newPassword, 10);
      await pool.query('UPDATE test_arena_admins SET password_hash = $1 WHERE username = $2', [newHash, username]);
      return res.json({ success: true, message: 'Password updated successfully' });
    } catch (err) { return res.status(500).json({ error: 'Server error: ' + err.message }); }
  }
  
  // All other admin endpoints require admin auth
  const admin = getAuthUser(req);
  if (!admin || admin.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  await ensureAdsTable(pool).catch(() => {});
  
  if (action === 'stats') {
    try {
      const [users, ideas, pending, payouts, flagged, suspended, paidOut, activeToday] = await Promise.all([
        pool.query('SELECT COUNT(*) as c FROM test_arena_users'),
        pool.query('SELECT COUNT(*) as c FROM test_arena_ideas'),
        pool.query("SELECT COUNT(*) as c FROM test_arena_ideas WHERE status = 'pending'"),
        pool.query("SELECT COUNT(*) as c, COALESCE(SUM(amount),0) as t FROM test_arena_payouts WHERE status = 'pending'"),
        pool.query("SELECT COUNT(*) as c FROM test_arena_ideas WHERE ai_detection = 'ai'"),
        pool.query("SELECT COUNT(*) as c FROM test_arena_users WHERE status = 'suspended'"),
        pool.query("SELECT COALESCE(SUM(amount),0) as t FROM test_arena_payouts WHERE status = 'paid'"),
        pool.query("SELECT COUNT(*) as c FROM test_arena_users WHERE updated_at > NOW() - INTERVAL '24 hours'"),
      ]);
      return res.json({
        totalUsers: parseInt(users.rows[0].c), activeToday: parseInt(activeToday.rows[0].c),
        totalIdeas: parseInt(ideas.rows[0].c), pendingReviews: parseInt(pending.rows[0].c),
        pendingPayouts: parseInt(payouts.rows[0].c), pendingPayoutsTotal: parseFloat(payouts.rows[0].t),
        flaggedAiContent: parseInt(flagged.rows[0].c), activeSuspensions: parseInt(suspended.rows[0].c),
        totalPaidOut: parseFloat(paidOut.rows[0].t),
      });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'pending') {
    try {
      const result = await pool.query(`SELECT i.*, u.name as user_name, u.whatsapp as user_whatsapp FROM test_arena_ideas i JOIN test_arena_users u ON i.user_id = u.id WHERE i.status IN ('pending','flagged') ORDER BY i.submitted_at DESC`);
      return res.json(result.rows.map(r => ({ id: r.id, userId: r.user_id, userName: r.user_name, userWhatsapp: r.user_whatsapp, category: r.category, problem: r.problem, solution: r.solution, revenue: r.revenue, cost: r.cost, aiScore: r.ai_score, aiDetection: r.ai_detection, detectionConfidence: r.detection_confidence, status: r.status, submittedAt: r.submitted_at })));
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'users') {
    try {
      const result = await pool.query(`SELECT *, (SELECT COUNT(*) FROM test_arena_ideas WHERE user_id = test_arena_users.id) as idea_count FROM test_arena_users ORDER BY created_at DESC`);
      return res.json(result.rows.map(u => ({ id: u.id, name: u.name, whatsapp: u.whatsapp, momo: u.momo, rank: u.rank, points: u.points, cashBalance: parseFloat(u.cash_balance), lifetimeEarned: parseFloat(u.lifetime_earned), status: u.status, offenses: u.offenses, suspendedUntil: u.suspended_until, ipAddress: u.ip_address, deviceInfo: u.device_info, ideaCount: parseInt(u.idea_count), isPremium: u.is_premium, referralCode: u.referral_code, rankOverride: u.rank_override || false, welcomeBonusClaimed: u.welcome_bonus_claimed || false, joined: u.created_at })));
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'payouts') {
    try {
      const { status } = req.query;
      const filter = status && status !== 'all' ? 'WHERE p.status = $1' : '';
      const params = status && status !== 'all' ? [status] : [];
      const result = await pool.query(`SELECT p.*, u.name as user_name, u.whatsapp as user_whatsapp FROM test_arena_payouts p JOIN test_arena_users u ON p.user_id = u.id ${filter} ORDER BY p.requested_at DESC`, params);
      return res.json(result.rows.map(p => ({ id: p.id, userId: p.user_id, userName: p.user_name, userWhatsapp: p.user_whatsapp, amount: parseFloat(p.amount), momoNumber: p.momo_number, network: p.network, status: p.status, requestedAt: p.requested_at, paidAt: p.paid_at })));
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'approve' && method === 'POST') {
    try {
      const { id, points, cash } = req.body;
      const ideaResult = await pool.query(`UPDATE test_arena_ideas SET status = 'approved', points_awarded = $1, cash_awarded = $2, reviewed_at = NOW(), reviewed_by = $3 WHERE id = $4 RETURNING user_id`, [points, cash, admin.username, id]);
      if (ideaResult.rows.length === 0) return res.status(404).json({ error: 'Idea not found' });
      const userId = ideaResult.rows[0].user_id;
      await pool.query('UPDATE test_arena_users SET points = points + $1, cash_balance = cash_balance + $2, lifetime_earned = lifetime_earned + $2, xp = xp + $1 WHERE id = $3', [points, cash, userId]);
      await pool.query('INSERT INTO test_arena_transactions (user_id, type, description, amount, points, status) VALUES ($1,$2,$3,$4,$5,$6)', [userId, 'earn', 'Idea approved', cash, points, 'paid']);
      await logCompetitionScore(userId, 'idea_approved', parseInt(points), `Idea approved: +${points} pts`);
      const xpR = await pool.query('SELECT xp, cash_balance, name, momo FROM test_arena_users WHERE id = $1', [userId]);
      const xp = xpR.rows[0]?.xp || 0;
      const newBalance = parseFloat(xpR.rows[0]?.cash_balance || 0);
      const userName = (xpR.rows[0]?.name || 'Unknown').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      const userMomo = xpR.rows[0]?.momo || '';
      const overrideR = await pool.query('SELECT rank, rank_override FROM test_arena_users WHERE id = $1', [userId]);
      let rank = overrideR.rows[0]?.rank || 'Bronze';
      if (!overrideR.rows[0]?.rank_override) {
        if (xp >= 10000) rank = 'Diamond'; else if (xp >= 5000) rank = 'Gold'; else if (xp >= 2000) rank = 'Silver';
        await pool.query('UPDATE test_arena_users SET rank = $1 WHERE id = $2', [rank, userId]);
      }
      // Notify about approval
      let approvalMsg = `✅ <b>Idea Approved!</b>\n\n👤 ${userName}\n⭐ ${points} pts + GH₵${cash} awarded\n📊 Rank: ${rank}`;
      if (newBalance >= 20) {
        approvalMsg += `\n\n💰 <b>Ready to withdraw!</b> Balance is now GH₵${newBalance.toFixed(2)} — ${userName} can request a MoMo payout to ${userMomo}.`;
      }
      await sendTelegramNotification(process.env.TELEGRAM_BOT_TOKEN, process.env.TELEGRAM_CHAT_ID, approvalMsg);
      return res.json({ success: true, message: `${points} pts + GH₵${cash} awarded`, rank });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'reject' && method === 'POST') {
    try {
      const { id } = req.body;
      await pool.query(`UPDATE test_arena_ideas SET status = 'rejected', reviewed_at = NOW(), reviewed_by = $1 WHERE id = $2`, [admin.username, id]);
      // Notify about rejection
      await sendTelegramNotification(process.env.TELEGRAM_BOT_TOKEN, process.env.TELEGRAM_CHAT_ID, 
        `❌ <b>Idea Rejected</b>\n\nAn idea has been rejected during review.`);
      return res.json({ success: true, message: 'Idea rejected' });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'suspend' && method === 'POST') {
    try {
      const { userId, hours } = req.body;
      const until = new Date(Date.now() + (hours || 24) * 3600000);
      await pool.query('UPDATE test_arena_users SET status = $1, suspended_until = $2, offenses = offenses + 1 WHERE id = $3', ['suspended', until, userId]);
      return res.json({ success: true, message: `Suspended ${hours || 24}h`, suspendedUntil: until });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'activate' && method === 'POST') {
    try {
      const { userId } = req.body;
      await pool.query('UPDATE test_arena_users SET status = $1, suspended_until = NULL, offenses = 0 WHERE id = $2', ['active', userId]);
      return res.json({ success: true, message: 'User activated' });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'mark-paid' && method === 'POST') {
    try {
      const { payoutId } = req.body;
      const pr = await pool.query('UPDATE test_arena_payouts SET status = $1, paid_at = NOW() WHERE id = $2 RETURNING user_id, amount, momo_number', ['paid', payoutId]);
      if (pr.rows.length === 0) return res.status(404).json({ error: 'Payout not found' });
      const p = pr.rows[0];
      await pool.query('UPDATE test_arena_users SET lifetime_cashout = lifetime_cashout + $1 WHERE id = $2', [p.amount, p.user_id]);
      await pool.query("UPDATE test_arena_transactions SET status = 'paid' WHERE user_id = $1 AND type = 'cashout' AND status = 'pending'", [p.user_id]);
      // Notify about payout
      await sendTelegramNotification(process.env.TELEGRAM_BOT_TOKEN, process.env.TELEGRAM_CHAT_ID, 
        `💸 <b>Payout Marked as Paid</b>\n\n💰 GH₵${p.amount} to ${p.momo_number}`);
      return res.json({ success: true, message: `GH₵${p.amount} paid to ${p.momo_number}` });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'seed' && method === 'POST') {
    try {
      const { users } = req.body;
      const results = [];
      const bcrypt = require('bcryptjs');
      
      for (const u of users) {
        // Check if user exists
        const existing = await pool.query('SELECT id FROM test_arena_users WHERE whatsapp = $1', [u.whatsapp]);
        let userId;
        
        if (existing.rows.length > 0) {
          userId = existing.rows[0].id;
        } else {
          // Create user
          const hash = bcrypt.hashSync(u.password || 'Arena2026!', 10);
          const fpHash = require('crypto').createHash('md5').update(u.whatsapp + '_seed').digest('hex');
          const newUser = await pool.query(
            'INSERT INTO test_arena_users (name, whatsapp, momo, password_hash, fingerprint_hash, device_info, ip_address) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id',
            [u.name, u.whatsapp, u.momo || u.whatsapp, hash, fpHash, JSON.stringify({seed: true}), '127.0.0.1']
          );
          userId = newUser.rows[0].id;
        }
        
        // Create idea if provided
        if (u.idea) {
          const ideaRes = await pool.query(
            'INSERT INTO test_arena_ideas (user_id, category, problem, solution, revenue, cost, ai_score, ai_detection, detection_confidence, originality, clarity, feasibility, income_potential, status, points_awarded, cash_awarded, reviewed_at, reviewed_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,NOW(),$17) RETURNING id',
            [userId, u.idea.category, u.idea.problem, u.idea.solution, u.idea.revenue, u.idea.cost,
             parseInt(u.idea.score || 75), false, 0, parseInt(u.idea.originality || 15), parseInt(u.idea.clarity || 15), parseInt(u.idea.feasibility || 15), parseInt(u.idea.income || 15),
             u.idea.status || 'approved', u.idea.points || 0, u.idea.cash || 0, 'admin']
          );
          
          if ((u.idea.status || 'approved') === 'approved' && (u.idea.points || 0) > 0) {
            await pool.query('UPDATE test_arena_users SET points = points + $1, cash_balance = cash_balance + $2, lifetime_earned = lifetime_earned + $2, xp = xp + $1 WHERE id = $3', [parseInt(u.idea.points), parseFloat(u.idea.cash), userId]);
            await pool.query('INSERT INTO test_arena_transactions (user_id, type, description, amount, points, status) VALUES ($1,$2,$3,$4,$5,$6)', [userId, 'earn', 'Idea approved', u.idea.cash, u.idea.points, 'paid']);
            await logCompetitionScore(userId, 'idea_approved', parseInt(u.idea.points), `Bulk idea approved: +${u.idea.points} pts`);
            
            // Update rank (respect manual overrides)
            const xpRO = await pool.query('SELECT xp, rank, rank_override FROM test_arena_users WHERE id = $1', [userId]);
            const xp = xpRO.rows[0]?.xp || 0;
            let rank = xpRO.rows[0]?.rank || 'Bronze';
            if (!xpRO.rows[0]?.rank_override) {
              if (xp >= 10000) rank = 'Diamond'; else if (xp >= 5000) rank = 'Gold'; else if (xp >= 2000) rank = 'Silver';
              await pool.query('UPDATE test_arena_users SET rank = $1 WHERE id = $2', [rank, userId]);
            }
          }
        }
        
        // Create withdrawal if requested
        if (u.withdraw && u.withdraw > 0) {
          const balR = await pool.query('SELECT cash_balance, momo FROM test_arena_users WHERE id = $1', [userId]);
          const bal = parseFloat(balR.rows[0].cash_balance);
          if (bal >= u.withdraw) {
            const momo = balR.rows[0].momo;
            const momoStr = momo.replace(/\s/g, '');
            let network = 'MTN';
            if (momoStr.startsWith('026') || momoStr.startsWith('056') || momoStr.startsWith('027') || momoStr.startsWith('057')) network = 'AirtelTigo';
            else if (momoStr.startsWith('025') || momoStr.startsWith('059')) network = 'Telecel';
            
            const payout = await pool.query('INSERT INTO test_arena_payouts (user_id, amount, momo_number, network, status, paid_at) VALUES ($1,$2,$3,$4,$5,NOW()) RETURNING id', [userId, parseFloat(u.withdraw), momo, network, 'paid']);
            await pool.query('UPDATE test_arena_users SET cash_balance = cash_balance - $1, lifetime_cashout = lifetime_cashout + $1 WHERE id = $2', [parseFloat(u.withdraw), userId]);
            await pool.query('INSERT INTO test_arena_transactions (user_id, type, description, amount, points, status) VALUES ($1,$2,$3,$4,0,$5)', [userId, 'cashout', 'Withdrawal to ' + momo, -u.withdraw, 'paid']);
          }
        }
        
        results.push({ name: u.name, userId });
      }
      
      return res.json({ success: true, created: results.length, results });
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }
  
  // === FULL ADMIN POWERS ===

  // Get all ideas (with optional status filter)
  if (action === 'all-ideas') {
    try {
      const { status, userId } = req.query;
      let query = 'SELECT i.*, u.name as user_name, u.whatsapp as user_whatsapp FROM test_arena_ideas i JOIN test_arena_users u ON i.user_id = u.id';
      const conditions = [];
      const params = [];
      let pIdx = 1;
      if (status && status !== 'all') { conditions.push(`i.status = $${pIdx++}`); params.push(status); }
      if (userId) { conditions.push(`i.user_id = $${pIdx++}`); params.push(userId); }
      if (conditions.length > 0) query += ' WHERE ' + conditions.join(' AND ');
      query += ' ORDER BY i.submitted_at DESC LIMIT 200';
      const result = await pool.query(query, params);
      return res.json(result.rows.map(r => ({ id: r.id, userId: r.user_id, userName: r.user_name, userWhatsapp: r.user_whatsapp, category: r.category, problem: r.problem, solution: r.solution, revenue: r.revenue, cost: r.cost, aiScore: r.ai_score, aiDetection: r.ai_detection, status: r.status, pointsAwarded: r.points_awarded, cashAwarded: r.cash_awarded, submittedAt: r.submitted_at, reviewedAt: r.reviewed_at })));
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  // Get user details with all their ideas and transactions
  if (action === 'user-details') {
    try {
      const { userId } = req.query;
      const [userRes, ideasRes, txRes, payoutsRes] = await Promise.all([
        pool.query('SELECT * FROM test_arena_users WHERE id = $1', [userId]),
        pool.query('SELECT * FROM test_arena_ideas WHERE user_id = $1 ORDER BY submitted_at DESC', [userId]),
        pool.query('SELECT * FROM test_arena_transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50', [userId]),
        pool.query('SELECT * FROM test_arena_payouts WHERE user_id = $1 ORDER BY requested_at DESC', [userId]),
      ]);
      if (userRes.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      const u = userRes.rows[0];
      return res.json({
        id: u.id, name: u.name, whatsapp: u.whatsapp, momo: u.momo, rank: u.rank,
        points: u.points, cashBalance: parseFloat(u.cash_balance), lifetimeEarned: parseFloat(u.lifetime_earned),
        lifetimeCashout: parseFloat(u.lifetime_cashout || 0), status: u.status, offenses: u.offenses,
        suspendedUntil: u.suspended_until, ipAddress: u.ip_address, deviceInfo: u.device_info,
        joined: u.created_at, ideas: ideasRes.rows, transactions: txRes.rows, payouts: payoutsRes.rows,
      });
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  // Delete a specific idea (optionally reverse rewards)
  if (action === 'delete-idea' && method === 'POST') {
    try {
      const { ideaId, reverseRewards } = req.body;
      const idea = await pool.query('SELECT * FROM test_arena_ideas WHERE id = $1', [ideaId]);
      if (idea.rows.length === 0) return res.status(404).json({ error: 'Idea not found' });
      const ideaData = idea.rows[0];
      
      // If reversing rewards and idea was approved
      if (reverseRewards && ideaData.status === 'approved' && (ideaData.points_awarded > 0 || ideaData.cash_awarded > 0)) {
        await pool.query('UPDATE test_arena_users SET points = GREATEST(points - $1, 0), cash_balance = GREATEST(cash_balance - $2, 0), xp = GREATEST(xp - $1, 0) WHERE id = $3', [ideaData.points_awarded, ideaData.cash_awarded, ideaData.user_id]);
        await pool.query('INSERT INTO test_arena_transactions (user_id, type, description, amount, points, status) VALUES ($1,$2,$3,$4,$5,$6)', [ideaData.user_id, 'adjustment', 'Idea deleted - rewards reversed', -parseFloat(ideaData.cash_awarded), -ideaData.points_awarded, 'paid']);
        // Recalculate rank (respect manual overrides)
        const xpRD = await pool.query('SELECT xp, rank, rank_override FROM test_arena_users WHERE id = $1', [ideaData.user_id]);
        const xpD = xpRD.rows[0]?.xp || 0;
        let rankD = xpRD.rows[0]?.rank || 'Bronze';
        if (!xpRD.rows[0]?.rank_override) {
          if (xpD >= 10000) rankD = 'Diamond'; else if (xpD >= 5000) rankD = 'Gold'; else if (xpD >= 2000) rankD = 'Silver';
          await pool.query('UPDATE test_arena_users SET rank = $1 WHERE id = $2', [rankD, ideaData.user_id]);
        }
      }
      
      await pool.query('DELETE FROM test_arena_ideas WHERE id = $1', [ideaId]);
      return res.json({ success: true, message: 'Idea deleted' + (reverseRewards ? ' + rewards reversed' : '') });
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  // Edit user details
  if (action === 'edit-user' && method === 'POST') {
    try {
      const { userId, name, whatsapp, momo, rank, points, cashBalance, status } = req.body;
      const updates = [];
      const params = [];
      let pIdx = 1;
      
      if (name !== undefined) { updates.push(`name = $${pIdx++}`); params.push(name); }
      if (whatsapp !== undefined) { updates.push(`whatsapp = $${pIdx++}`); params.push(whatsapp); }
      if (momo !== undefined) { updates.push(`momo = $${pIdx++}`); params.push(momo); }
      if (rank !== undefined) { updates.push(`rank = $${pIdx++}`); params.push(rank); updates.push(`rank_override = $${pIdx++}`); params.push(true); }
      if (points !== undefined) { updates.push(`points = $${pIdx++}`); params.push(parseInt(points)); }
      if (cashBalance !== undefined) { updates.push(`cash_balance = $${pIdx++}`); params.push(parseFloat(cashBalance)); }
      if (status !== undefined) { updates.push(`status = $${pIdx++}`); params.push(status); }
      
      if (updates.length === 0) return res.status(400).json({ error: 'No fields to update' });
      
      params.push(userId);
      const result = await pool.query(`UPDATE test_arena_users SET ${updates.join(', ')} WHERE id = $${pIdx} RETURNING *`, params);
      if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      const u = result.rows[0];
      return res.json({ success: true, message: 'User updated', user: { id: u.id, name: u.name, whatsapp: u.whatsapp, momo: u.momo, rank: u.rank, points: u.points, cashBalance: parseFloat(u.cash_balance), status: u.status } });
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  // Adjust user balance (add or remove points/cash)
  if (action === 'adjust-balance' && method === 'POST') {
    try {
      const { userId, pointsDelta, cashDelta, description } = req.body;
      if (pointsDelta) await pool.query('UPDATE test_arena_users SET points = GREATEST(points + $1, 0), xp = GREATEST(xp + $1, 0) WHERE id = $2', [parseInt(pointsDelta), userId]);
      if (cashDelta) {
        await pool.query('UPDATE test_arena_users SET cash_balance = GREATEST(cash_balance + $1, 0) WHERE id = $2', [parseFloat(cashDelta), userId]);
        if (parseFloat(cashDelta) > 0) {
          await pool.query('UPDATE test_arena_users SET lifetime_earned = lifetime_earned + $1 WHERE id = $2', [parseFloat(cashDelta), userId]);
        }
      }
      await pool.query('INSERT INTO test_arena_transactions (user_id, type, description, amount, points, status) VALUES ($1,$2,$3,$4,$5,$6)', [userId, 'adjustment', description || 'Admin adjustment', parseFloat(cashDelta) || 0, parseInt(pointsDelta) || 0, 'paid']);
      // Recalculate rank (respect manual overrides)
      const xpRA = await pool.query('SELECT xp, rank, rank_override FROM test_arena_users WHERE id = $1', [userId]);
      const xpA = xpRA.rows[0]?.xp || 0;
      let rankA = xpRA.rows[0]?.rank || 'Bronze';
      if (!xpRA.rows[0]?.rank_override) {
        if (xpA >= 10000) rankA = 'Diamond'; else if (xpA >= 5000) rankA = 'Gold'; else if (xpA >= 2000) rankA = 'Silver';
        await pool.query('UPDATE test_arena_users SET rank = $1 WHERE id = $2', [rankA, userId]);
      }
      return res.json({ success: true, message: `Adjusted: ${pointsDelta || 0} pts, GH₵${cashDelta || 0}`, rank: rankA });
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  // Clear rank override — return to automatic XP-based rank calculation
  if (action === 'clear-rank-override' && method === 'POST') {
    try {
      const { userId } = req.body;
      if (!userId) return res.status(400).json({ error: 'userId required' });
      const xpR = await pool.query('SELECT xp FROM test_arena_users WHERE id = $1', [userId]);
      const xp = xpR.rows[0]?.xp || 0;
      let rank = 'Bronze';
      if (xp >= 10000) rank = 'Diamond'; else if (xp >= 5000) rank = 'Gold'; else if (xp >= 2000) rank = 'Silver';
      await pool.query('UPDATE test_arena_users SET rank = $1, rank_override = FALSE WHERE id = $2', [rank, userId]);
      return res.json({ success: true, message: `Rank override cleared. Recalculated to ${rank}`, rank });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }

  // Reset user password — forces user to set a brand-new password on next login
  if (action === 'reset-password' && method === 'POST') {
    try {
      const { userId } = req.body;
      if (!userId) return res.status(400).json({ error: 'userId required' });
      // Replace hash with a cryptographically random unguessable value + flag reset
      const crypto = require('crypto');
      const bcrypt = require('bcryptjs');
      const randomPw = crypto.randomBytes(32).toString('hex');
      const randomHash = bcrypt.hashSync(randomPw, 10);
      await pool.query('UPDATE test_arena_users SET password_hash = $1, must_reset_password = TRUE WHERE id = $2', [randomHash, userId]);
      return res.json({ success: true, message: 'Password cleared — user must set a new password on next login' });
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }



  // Permanently ban a user
  if (action === 'ban-user' && method === 'POST') {
    try {
      const { userId, reason } = req.body;
      await pool.query("UPDATE test_arena_users SET status = 'banned', suspended_until = NULL WHERE id = $1", [userId]);
      await pool.query("UPDATE test_arena_ideas SET status = 'rejected' WHERE user_id = $1 AND status = 'pending'", [userId]);
      return res.json({ success: true, message: 'User permanently banned' });
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  // Delete a payout record
  if (action === 'delete-payout' && method === 'POST') {
    try {
      const { payoutId } = req.body;
      const pr = await pool.query('SELECT * FROM test_arena_payouts WHERE id = $1', [payoutId]);
      if (pr.rows.length === 0) return res.status(404).json({ error: 'Payout not found' });
      const payout = pr.rows[0];
      // If payout was paid, refund the cashout amount to user balance
      if (payout.status === 'paid') {
        await pool.query('UPDATE test_arena_users SET cash_balance = cash_balance + $1, lifetime_cashout = GREATEST(lifetime_cashout - $1, 0) WHERE id = $2', [payout.amount, payout.user_id]);
      }
      await pool.query('DELETE FROM test_arena_payouts WHERE id = $1', [payoutId]);
      return res.json({ success: true, message: 'Payout deleted' + (payout.status === 'paid' ? ' + balance refunded' : '') });
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  // Manually create a payout for a user
  if (action === 'create-payout' && method === 'POST') {
    try {
      const { userId, amount, momoNumber, network, status } = req.body;
      const userR = await pool.query('SELECT * FROM test_arena_users WHERE id = $1', [userId]);
      if (userR.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      const user = userR.rows[0];
      const momo = momoNumber || user.momo;
      const net = network || 'MTN';
      const st = status || 'pending';
      const payout = await pool.query('INSERT INTO test_arena_payouts (user_id, amount, momo_number, network, status, paid_at) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id', [userId, parseFloat(amount), momo, net, st, st === 'paid' ? new Date() : null]);
      if (st === 'paid') {
        await pool.query('UPDATE test_arena_users SET lifetime_cashout = lifetime_cashout + $1 WHERE id = $2', [parseFloat(amount), userId]);
      }
      await pool.query('INSERT INTO test_arena_transactions (user_id, type, description, amount, points, status) VALUES ($1,$2,$3,$4,0,$5)', [userId, 'cashout', `Manual payout to ${momo}`, -parseFloat(amount), st]);
      return res.json({ success: true, message: `Payout created: GH₵${amount} to ${momo}`, payoutId: payout.rows[0].id });
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  // Search users by name, phone, or status
  if (action === 'search') {
    try {
      const { q } = req.query;
      if (!q) return res.json([]);
      const result = await pool.query('SELECT id, name, whatsapp, momo, rank, points, cash_balance, status FROM test_arena_users WHERE name ILIKE $1 OR whatsapp ILIKE $1 OR momo ILIKE $1 OR status ILIKE $1 OR rank ILIKE $1 ORDER BY created_at DESC LIMIT 50', [`%${q}%`]);
      return res.json(result.rows.map(u => ({ id: u.id, name: u.name, whatsapp: u.whatsapp, momo: u.momo, rank: u.rank, points: u.points, cashBalance: parseFloat(u.cash_balance), status: u.status })));
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  // Get all transactions (for admin audit log)
  if (action === 'transactions') {
    try {
      const { userId, limit } = req.query;
      let query = 'SELECT t.*, u.name as user_name FROM test_arena_transactions t JOIN test_arena_users u ON t.user_id = u.id';
      const params = [];
      if (userId) { query += ' WHERE t.user_id = $1'; params.push(userId); }
      query += ' ORDER BY t.created_at DESC LIMIT $' + (params.length + 1);
      params.push(parseInt(limit) || 100);
      const result = await pool.query(query, params);
      return res.json(result.rows.map(t => ({ id: t.id, userId: t.user_id, userName: t.user_name, type: t.type, description: t.description, amount: parseFloat(t.amount), points: t.points, status: t.status, createdAt: t.created_at })));
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  if (action === 'delete-user' && method === 'POST') {
    try {
      const { userId } = req.body;
      // Delete user's ideas first (foreign key), then the user
      await pool.query('DELETE FROM test_arena_ideas WHERE user_id = $1', [userId]);
      await pool.query('DELETE FROM test_arena_transactions WHERE user_id = $1', [userId]);
      await pool.query('DELETE FROM test_arena_payouts WHERE user_id = $1', [userId]);
      await pool.query('DELETE FROM test_arena_users WHERE id = $1', [userId]);
      return res.json({ success: true, message: 'User deleted' });
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }
  
  // Ads system
  if (action === 'ads-list') {
    try {
      const result = await pool.query('SELECT * FROM test_arena_ads ORDER BY created_at DESC');
      return res.json(result.rows.map(a => ({
        id: a.id, sponsorName: a.sponsor_name, title: a.title, imageUrl: a.image_url,
        targetUrl: a.target_url, placement: a.placement, active: a.active,
        impressions: a.impressions, clicks: a.clicks, createdAt: a.created_at,
      })));
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  if (action === 'ads-create' && method === 'POST') {
    try {
      const { sponsorName, title, imageUrl, targetUrl, placement, active } = req.body;
      if (!sponsorName || !title || !imageUrl || !targetUrl) return res.status(400).json({ error: 'sponsorName, title, imageUrl and targetUrl are required' });
      const result = await pool.query(
        `INSERT INTO test_arena_ads (sponsor_name, title, image_url, target_url, placement, active)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [sponsorName, title, imageUrl, targetUrl, placement || 'dashboard', active !== false]
      );
      return res.json({ success: true, id: result.rows[0].id });
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  if (action === 'ads-update' && method === 'POST') {
    try {
      const { id, sponsorName, title, imageUrl, targetUrl, placement, active } = req.body;
      if (!id) return res.status(400).json({ error: 'id required' });
      await pool.query(
        `UPDATE test_arena_ads SET sponsor_name = $1, title = $2, image_url = $3, target_url = $4, placement = $5, active = $6 WHERE id = $7`,
        [sponsorName, title, imageUrl, targetUrl, placement, active, id]
      );
      return res.json({ success: true });
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  if (action === 'ads-delete' && method === 'POST') {
    try {
      const { id } = req.body;
      await pool.query('DELETE FROM test_arena_ads WHERE id = $1', [id]);
      return res.json({ success: true });
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  // ── Premium upgrade approval ─────────────────────────────────────────────
  if (action === 'approve-premium' && req.method === 'POST') {
    const { userId } = req.body || {};
    if (!userId) return res.status(400).json({ error: 'Missing userId' });
    try {
      const pool = getPool();
      await pool.query('UPDATE test_arena_users SET is_premium = true, premium_paid_at = NOW() WHERE id = $1', [userId]);
      try {
        const botToken = process.env.TELEGRAM_BOT_TOKEN;
        const chatId = process.env.TELEGRAM_CHAT_ID;
        const u = await pool.query('SELECT name FROM test_arena_users WHERE id = $1', [userId]);
        if (botToken && chatId) {
          await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, parse_mode: 'HTML',
              text: `👑 Premium activated for ${u.rows[0]?.name || 'user'}!` })
          });
        }
      } catch (_) {}
      return res.json({ success: true, message: 'Premium activated!' });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }

  if (action === 'revoke-premium' && req.method === 'POST') {
    const { userId } = req.body || {};
    if (!userId) return res.status(400).json({ error: 'Missing userId' });
    try {
      const pool = getPool();
      await pool.query('UPDATE test_arena_users SET is_premium = false WHERE id = $1', [userId]);
      return res.json({ success: true, message: 'Premium revoked.' });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }

  res.status(404).json({ error: 'Unknown admin endpoint' });
};
