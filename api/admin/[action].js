const { getPool } = require('../_lib/db');
const { signToken, comparePassword, getAuthUser } = require('../_lib/auth');
const { applyCors } = require('../_lib/cors');

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  const action = req.query.action;
  const method = req.method;
  
  // Login (no auth required)
  if (action === 'login' && method === 'POST') {
    try {
      const { username, password } = req.body;
      if (!username || !password) return res.status(400).json({ error: 'Credentials required' });
      const pool = getPool();
      const result = await pool.query('SELECT * FROM arena_admins WHERE username = $1', [username]);
      if (result.rows.length === 0) return res.status(401).json({ error: 'Invalid credentials' });
      const admin = result.rows[0];
      if (!comparePassword(password, admin.password_hash)) return res.status(401).json({ error: 'Invalid credentials' });
      return res.json({ token: signToken({ id: admin.id, username: admin.username, role: 'admin' }, '24h'), username: admin.username });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  // All other admin endpoints require admin auth
  const admin = getAuthUser(req);
  if (!admin || admin.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  const pool = getPool();
  
  if (action === 'stats') {
    try {
      const [users, ideas, pending, payouts, flagged, suspended, paidOut, activeToday] = await Promise.all([
        pool.query('SELECT COUNT(*) as c FROM arena_users'),
        pool.query('SELECT COUNT(*) as c FROM arena_ideas'),
        pool.query("SELECT COUNT(*) as c FROM arena_ideas WHERE status = 'pending'"),
        pool.query("SELECT COUNT(*) as c, COALESCE(SUM(amount),0) as t FROM arena_payouts WHERE status = 'pending'"),
        pool.query("SELECT COUNT(*) as c FROM arena_ideas WHERE ai_detection = 'ai'"),
        pool.query("SELECT COUNT(*) as c FROM arena_users WHERE status = 'suspended'"),
        pool.query("SELECT COALESCE(SUM(amount),0) as t FROM arena_payouts WHERE status = 'paid'"),
        pool.query("SELECT COUNT(*) as c FROM arena_users WHERE updated_at > NOW() - INTERVAL '24 hours'"),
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
      const result = await pool.query(`SELECT i.*, u.name as user_name, u.whatsapp as user_whatsapp FROM arena_ideas i JOIN arena_users u ON i.user_id = u.id WHERE i.status IN ('pending','flagged') ORDER BY i.submitted_at DESC`);
      return res.json(result.rows.map(r => ({ id: r.id, userId: r.user_id, userName: r.user_name, userWhatsapp: r.user_whatsapp, category: r.category, problem: r.problem, solution: r.solution, revenue: r.revenue, cost: r.cost, aiScore: r.ai_score, aiDetection: r.ai_detection, detectionConfidence: r.detection_confidence, status: r.status, submittedAt: r.submitted_at })));
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'users') {
    try {
      const result = await pool.query(`SELECT id, name, whatsapp, momo, rank, points, cash_balance, lifetime_earned, status, offenses, suspended_until, ip_address, device_info, created_at, (SELECT COUNT(*) FROM arena_ideas WHERE user_id = arena_users.id) as idea_count FROM arena_users ORDER BY created_at DESC`);
      return res.json(result.rows.map(u => ({ id: u.id, name: u.name, whatsapp: u.whatsapp, momo: u.momo, rank: u.rank, points: u.points, cashBalance: parseFloat(u.cash_balance), lifetimeEarned: parseFloat(u.lifetime_earned), status: u.status, offenses: u.offenses, suspendedUntil: u.suspended_until, ipAddress: u.ip_address, deviceInfo: u.device_info, ideaCount: parseInt(u.idea_count), joined: u.created_at })));
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'payouts') {
    try {
      const { status } = req.query;
      const filter = status && status !== 'all' ? 'WHERE p.status = $1' : '';
      const params = status && status !== 'all' ? [status] : [];
      const result = await pool.query(`SELECT p.*, u.name as user_name, u.whatsapp as user_whatsapp FROM arena_payouts p JOIN arena_users u ON p.user_id = u.id ${filter} ORDER BY p.requested_at DESC`, params);
      return res.json(result.rows.map(p => ({ id: p.id, userId: p.user_id, userName: p.user_name, userWhatsapp: p.user_whatsapp, amount: parseFloat(p.amount), momoNumber: p.momo_number, network: p.network, status: p.status, requestedAt: p.requested_at, paidAt: p.paid_at })));
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'approve' && method === 'POST') {
    try {
      const { id, points, cash } = req.body;
      const ideaResult = await pool.query(`UPDATE arena_ideas SET status = 'approved', points_awarded = $1, cash_awarded = $2, reviewed_at = NOW(), reviewed_by = $3 WHERE id = $4 RETURNING user_id`, [points, cash, admin.username, id]);
      if (ideaResult.rows.length === 0) return res.status(404).json({ error: 'Idea not found' });
      const userId = ideaResult.rows[0].user_id;
      await pool.query('UPDATE arena_users SET points = points + $1, cash_balance = cash_balance + $2, lifetime_earned = lifetime_earned + $2, xp = xp + $1 WHERE id = $3', [points, cash, userId]);
      await pool.query('INSERT INTO arena_transactions (user_id, type, description, amount, points, status) VALUES ($1,$2,$3,$4,$5,$6)', [userId, 'earn', 'Idea approved', cash, points, 'paid']);
      const xpR = await pool.query('SELECT xp FROM arena_users WHERE id = $1', [userId]);
      const xp = xpR.rows[0]?.xp || 0;
      let rank = 'Bronze';
      if (xp >= 10000) rank = 'Diamond'; else if (xp >= 5000) rank = 'Gold'; else if (xp >= 2000) rank = 'Silver';
      await pool.query('UPDATE arena_users SET rank = $1 WHERE id = $2', [rank, userId]);
      return res.json({ success: true, message: `${points} pts + GH₵${cash} awarded`, rank });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'reject' && method === 'POST') {
    try {
      const { id } = req.body;
      await pool.query(`UPDATE arena_ideas SET status = 'rejected', reviewed_at = NOW(), reviewed_by = $1 WHERE id = $2`, [admin.username, id]);
      return res.json({ success: true, message: 'Idea rejected' });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'suspend' && method === 'POST') {
    try {
      const { userId, hours } = req.body;
      const until = new Date(Date.now() + (hours || 24) * 3600000);
      await pool.query('UPDATE arena_users SET status = $1, suspended_until = $2, offenses = offenses + 1 WHERE id = $3', ['suspended', until, userId]);
      return res.json({ success: true, message: `Suspended ${hours || 24}h`, suspendedUntil: until });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'activate' && method === 'POST') {
    try {
      const { userId } = req.body;
      await pool.query('UPDATE arena_users SET status = $1, suspended_until = NULL, offenses = 0 WHERE id = $2', ['active', userId]);
      return res.json({ success: true, message: 'User activated' });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'mark-paid' && method === 'POST') {
    try {
      const { payoutId } = req.body;
      const pr = await pool.query('UPDATE arena_payouts SET status = $1, paid_at = NOW() WHERE id = $2 RETURNING user_id, amount, momo_number', ['paid', payoutId]);
      if (pr.rows.length === 0) return res.status(404).json({ error: 'Payout not found' });
      const p = pr.rows[0];
      await pool.query('UPDATE arena_users SET lifetime_cashout = lifetime_cashout + $1 WHERE id = $2', [p.amount, p.user_id]);
      await pool.query("UPDATE arena_transactions SET status = 'paid' WHERE user_id = $1 AND type = 'cashout' AND status = 'pending'", [p.user_id]);
      return res.json({ success: true, message: `GH₵${p.amount} paid to ${p.momo_number}` });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'delete-user' && method === 'POST') {
    try {
      const { userId } = req.body;
      // Delete user's ideas first (foreign key), then the user
      await pool.query('DELETE FROM arena_ideas WHERE user_id = $1', [userId]);
      await pool.query('DELETE FROM arena_transactions WHERE user_id = $1', [userId]);
      await pool.query('DELETE FROM arena_payouts WHERE user_id = $1', [userId]);
      await pool.query('DELETE FROM arena_users WHERE id = $1', [userId]);
      return res.json({ success: true, message: 'User deleted' });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  res.status(404).json({ error: 'Unknown admin endpoint' });
};
