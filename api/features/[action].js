const { getPool } = require('../_lib/db')
const { logCompetitionScore } = require('../_lib/competition');
const { getAuthUser } = require('../_lib/auth');
const { applyCors } = require('../_lib/cors');
const { ensureSchema } = require('../_lib/migrate');

const REFERRAL_REWARD = 2.00;
const REFERRER_DAILY_LIMIT = 5;
const PREMIUM_PRICE = 50.00;
const OWNER_WHATSAPP = '0599931348';

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  await ensureSchema(getPool());
  const action = req.query.action;
  const pool = getPool();

  // ════════ REFERRAL ════════
  
  if (action === 'referral-info' && req.method === 'GET') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const u = await pool.query('SELECT referral_code, is_premium FROM test_arena_users WHERE id = $1', [user.id]);
      if (u.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      let referralCode = u.rows[0].referral_code;
      if (!referralCode) {
        referralCode = 'ARENA' + String(user.id).replace(/-/g, '').slice(0, 8).toUpperCase();
        await pool.query('UPDATE test_arena_users SET referral_code = $1 WHERE id = $2', [referralCode, user.id]);
      }
      const stats = await pool.query(
        `SELECT COUNT(*) as total, COUNT(*) FILTER (WHERE reward_given = true) as rewarded, COUNT(*) FILTER (WHERE created_at >= CURRENT_DATE) as today FROM test_arena_referrals WHERE referrer_id = $1`, [user.id]
      ).catch(() => ({ rows: [{ total: 0, rewarded: 0, today: 0 }] }));
      const recentReferrals = await pool.query(
        `SELECT r.created_at, u.name as referred_name FROM test_arena_referrals r JOIN test_arena_users u ON r.referred_id = u.id WHERE r.referrer_id = $1 ORDER BY r.created_at DESC LIMIT 10`, [user.id]
      ).catch(() => ({ rows: [] }));
      return res.json({
        referralCode, referralLink: `https://ideaarena.vercel.app/signup?ref=${referralCode}`,
        totalReferrals: parseInt(stats.rows[0]?.total || 0), rewardedReferrals: parseInt(stats.rows[0]?.rewarded || 0),
        todayReferrals: parseInt(stats.rows[0]?.today || 0), dailyLimit: REFERRER_DAILY_LIMIT, rewardPerReferral: REFERRAL_REWARD,
        recentReferrals: recentReferrals.rows.map(r => ({ name: r.referred_name, date: r.created_at })),
      });
    } catch (err) { console.error('[referral-info] error:', err.message, err.stack); return res.status(500).json({ error: 'Server error' }); }
  }

  if (action === 'referral-share' && req.method === 'POST') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const today = new Date().toISOString().split('T')[0];
      const alreadyShared = await pool.query(`SELECT id FROM test_arena_earn_log WHERE user_id = $1 AND task_type = 'social_share' AND created_at >= $2`, [user.id, today]).catch(() => ({ rows: [] }));
      if (alreadyShared.rows.length > 0) return res.status(409).json({ error: 'Already shared today!' });
      const reward = 0.15;
      await pool.query(`INSERT INTO test_arena_earn_log (user_id, task_id, task_type, reward) VALUES ($1, $2, 'social_share', $3)`, [user.id, 'share_' + today, reward]).catch(async (e) => {
        if (e.message.includes('relation')) { await pool.query(`CREATE TABLE IF NOT EXISTS test_arena_earn_log (id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, task_id VARCHAR(100) NOT NULL, task_type VARCHAR(20) NOT NULL, reward DECIMAL(10,2) NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW())`); await pool.query(`INSERT INTO test_arena_earn_log (user_id, task_id, task_type, reward) VALUES ($1, $2, 'social_share', $3)`, [user.id, 'share_' + today, reward]); }
      });
      await pool.query(`UPDATE test_arena_users SET cash_balance = cash_balance + $2, lifetime_earned = COALESCE(lifetime_earned, 0) + $2, points = points + 2 WHERE id = $1`, [user.id, reward]);
      await logCompetitionScore(user.id, 'referral', 2, 'Referral bonus: +2 pts');
      return res.json({ success: true, reward, message: `You earned GH₵${reward.toFixed(2)} for sharing! 🎉` });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }

  // ════════ PREMIUM ════════
  
  if (action === 'premium-status' && req.method === 'GET') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const u = await pool.query('SELECT is_premium, premium_paid_at FROM test_arena_users WHERE id = $1', [user.id]);
      if (u.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      return res.json({ isPremium: u.rows[0].is_premium, premiumPaidAt: u.rows[0].premium_paid_at, price: PREMIUM_PRICE,
        benefits: { fastWithdrawal: true, minWithdraw: 50, minIdeas: 1, noDailyLimit: true, bonusMultiplier: 1.5, tutorialAccess: true, chatBadge: true }
      });
    } catch (err) { console.error('[premium-status] error:', err.message, err.stack); return res.status(500).json({ error: 'Server error' }); }
  }

  if (action === 'premium-upgrade' && req.method === 'POST') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const u = await pool.query('SELECT is_premium FROM test_arena_users WHERE id = $1', [user.id]);
      if (u.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      if (u.rows[0].is_premium) return res.status(409).json({ error: 'Already premium!' });
      try {
        const botToken = process.env.TELEGRAM_BOT_TOKEN, chatId = process.env.TELEGRAM_CHAT_ID;
        if (botToken && chatId) {
          const userInfo = await pool.query('SELECT name, whatsapp, momo FROM test_arena_users WHERE id = $1', [user.id]);
          const ud = userInfo.rows[0];
          await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, parse_mode: 'HTML', text: `👑 <b>Premium Upgrade Request!</b>\n\n👤 ${ud.name}\n📱 ${ud.whatsapp}\n💰 MoMo: ${ud.momo}\n💵 Amount: GH₵${PREMIUM_PRICE}\n\nVerify MoMo payment and approve via admin panel.` })
          });
        }
      } catch (_) {}
      return res.json({ success: true, message: 'Premium upgrade initiated! Send GH₵50 to 0599931348 (MTN MoMo) and the admin will verify your payment.', price: PREMIUM_PRICE, momoNumber: '0599931348', network: 'MTN' });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }

  if (action === 'premium-check' && req.method === 'POST') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const u = await pool.query('SELECT is_premium, premium_paid_at FROM test_arena_users WHERE id = $1', [user.id]);
      return res.json({ isPremium: u.rows[0]?.is_premium, premiumPaidAt: u.rows[0]?.premium_paid_at });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }

  // ════════ CHAT ════════
  
  if (action === 'chat-messages' && req.method === 'GET') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const limit = Math.min(parseInt(req.query.limit) || 50, 100);
      const before = req.query.before;
      let query = `SELECT id, user_id, user_name, user_rank, is_premium, is_owner, message, created_at FROM test_arena_chat_messages`;
      let params = [];
      if (before) { query += ` WHERE id < $1`; params.push(parseInt(before)); }
      query += ` ORDER BY id DESC LIMIT $${params.length + 1}`;
      params.push(limit);
      const result = await pool.query(query, params);
      return res.json({ messages: result.rows.reverse() });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }

  if (action === 'chat-send' && req.method === 'POST') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const { message } = req.body || {};
      if (!message || typeof message !== 'string') return res.status(400).json({ error: 'Message required' });
      if (message.length > 500) return res.status(400).json({ error: 'Message too long (max 500 chars)' });
      const blocked = ['spam', 'scam', 'fuck', 'shit'];
      const lower = message.toLowerCase();
      for (const w of blocked) { if (lower.includes(w)) return res.status(400).json({ error: 'Message contains blocked content' }); }
      const u = await pool.query('SELECT name, whatsapp, rank, is_premium FROM test_arena_users WHERE id = $1', [user.id]);
      if (u.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      const ud = u.rows[0], isOwner = ud.whatsapp === OWNER_WHATSAPP;
      const recent = await pool.query(`SELECT COUNT(*) FROM test_arena_chat_messages WHERE user_id = $1 AND created_at >= NOW() - INTERVAL '30 seconds'`, [user.id]);
      if (parseInt(recent.rows[0].count) >= 5) return res.status(429).json({ error: 'Slow down! Wait a few seconds.' });
      const result = await pool.query(`INSERT INTO test_arena_chat_messages (user_id, user_name, user_rank, is_premium, is_owner, message) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at`, [user.id, ud.name, ud.rank || 'Bronze', ud.is_premium || false, isOwner, message.trim()]);
      return res.json({ success: true, message: { id: result.rows[0].id, user_id: user.id, user_name: ud.name, user_rank: ud.rank || 'Bronze', is_premium: ud.is_premium || false, is_owner: isOwner, message: message.trim(), created_at: result.rows[0].created_at } });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }

  if (action === 'chat-who' && req.method === 'GET') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const result = await pool.query(`SELECT DISTINCT user_name, user_rank, is_premium, is_owner, MAX(created_at) as last_active FROM test_arena_chat_messages WHERE created_at >= NOW() - INTERVAL '5 minutes' GROUP BY user_name, user_rank, is_premium, is_owner ORDER BY last_active DESC LIMIT 30`);
      return res.json({ users: result.rows });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }

  return res.status(404).json({ error: 'Unknown features action' });
};
