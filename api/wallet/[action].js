const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');
const { applyCors } = require('../_lib/cors');

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  const action = req.query.action;
  
  if (action === 'balance') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const pool = getPool();
      const result = await pool.query('SELECT cash_balance, points, lifetime_earned, lifetime_cashout FROM arena_users WHERE id = $1', [user.id]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      const u = result.rows[0];
      return res.json({ cashBalance: parseFloat(u.cash_balance), points: u.points, lifetimeEarned: parseFloat(u.lifetime_earned), lifetimeCashout: parseFloat(u.lifetime_cashout), withdrawThreshold: 20 });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'withdraw' && req.method === 'POST') {
    const authUser = getAuthUser(req);
    if (!authUser) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const pool = getPool();
      const userResult = await pool.query('SELECT cash_balance, momo FROM arena_users WHERE id = $1', [authUser.id]);
      if (userResult.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      const user = userResult.rows[0];
      const balance = parseFloat(user.cash_balance);
      if (balance < 20) return res.status(400).json({ error: `Minimum GH₵20. Balance: GH₵${balance.toFixed(2)}` });
      
      const existing = await pool.query('SELECT id FROM arena_payouts WHERE user_id = $1 AND status = $2', [authUser.id, 'pending']);
      if (existing.rows.length > 0) return res.status(400).json({ error: 'Pending withdrawal exists' });
      
      const momoStr = user.momo.replace(/\s/g, '');
      let network = 'MTN';
      if (momoStr.startsWith('026') || momoStr.startsWith('056') || momoStr.startsWith('027') || momoStr.startsWith('057')) network = 'AirtelTigo';
      else if (momoStr.startsWith('025') || momoStr.startsWith('059')) network = 'Telecel';
      
      const payout = await pool.query('INSERT INTO arena_payouts (user_id, amount, momo_number, network, status) VALUES ($1,$2,$3,$4,$5) RETURNING id, amount, requested_at', [authUser.id, balance, user.momo, network, 'pending']);
      await pool.query('UPDATE arena_users SET cash_balance = 0 WHERE id = $1', [authUser.id]);
      await pool.query('INSERT INTO arena_transactions (user_id, type, description, amount, points, status) VALUES ($1,$2,$3,$4,0,$5)', [authUser.id, 'cashout', `Withdrawal to ${user.momo}`, -balance, 'pending']);
      
      // Telegram withdrawal alert
      try {
        const botToken = process.env.TELEGRAM_BOT_TOKEN;
        const chatId = process.env.TELEGRAM_CHAT_ID;
        if (botToken && chatId) {
          const uRes = await pool.query('SELECT name FROM arena_users WHERE id = $1', [authUser.id]);
          const uName = (uRes.rows[0]?.name || 'Unknown').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
          await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, parse_mode: 'HTML',
              text: `💸 <b>Withdrawal Request!</b>\n\n👤 ${uName}\n💰 Amount: <b>GH₵${balance.toFixed(2)}</b>\n📱 MoMo: ${user.momo} (${network})\n\n⚠️ Action needed — process payment in admin panel.`
            })
          });
        }
      } catch (_) {}

      return res.json({ id: payout.rows[0].id, amount: parseFloat(payout.rows[0].amount), requestedAt: payout.rows[0].requested_at, momo: user.momo, network, message: 'Withdrawal requested! Money within 24h.' });
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'transactions') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const pool = getPool();
      const result = await pool.query('SELECT * FROM arena_transactions WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50', [user.id]);
      return res.json(result.rows.map(t => ({ id: t.id, type: t.type, description: t.description, amount: parseFloat(t.amount), points: t.points, status: t.status, date: t.created_at })));
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'leaderboard') {
    try {
      const pool = getPool();
      const result = await pool.query(`SELECT name, points, lifetime_earned, rank, (SELECT COUNT(*) FROM arena_ideas WHERE user_id = arena_users.id) as idea_count FROM arena_users WHERE status != 'suspended' ORDER BY lifetime_earned DESC LIMIT 50`);
      return res.json(result.rows.map((u, i) => ({ rank: i + 1, name: u.name, points: u.points, earnings: parseFloat(u.lifetime_earned), rankTier: u.rank, ideas: parseInt(u.idea_count) })));
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  res.status(404).json({ error: 'Unknown wallet endpoint' });
};
