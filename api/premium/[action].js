const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');
const { applyCors } = require('../_lib/cors');
const { ensureSchema } = require('../_lib/migrate');

const PREMIUM_PRICE = 50.00; // GH₵50 for premium
const PREMIUM_WITHDRAW_MIN = 20; // Premium users only need GH₵20 to withdraw
const PREMIUM_WITHDRAW_MIN_IDEAS = 1; // Premium users only need 1 approved idea

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  await ensureSchema(getPool());
  const action = req.query.action;

  // GET /api/premium/status — check if user is premium
  if (action === 'status' && req.method === 'GET') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const pool = getPool();
      const u = await pool.query('SELECT is_premium, premium_paid_at FROM arena_users WHERE id = $1', [user.id]);
      if (u.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      return res.json({
        isPremium: u.rows[0].is_premium,
        premiumPaidAt: u.rows[0].premium_paid_at,
        price: PREMIUM_PRICE,
        benefits: {
          fastWithdrawal: true,
          minWithdraw: PREMIUM_WITHDRAW_MIN,
          minIdeas: PREMIUM_WITHDRAW_MIN_IDEAS,
          noDailyLimit: true,
          bonusMultiplier: 1.5, // 50% more on every task
          tutorialAccess: true,
          chatBadge: true,
        }
      });
    } catch (err) {
      return res.status(500).json({ error: 'Server error' });
    }
  }

  // POST /api/premium/upgrade — initiate premium upgrade (manual payment verification)
  if (action === 'upgrade' && req.method === 'POST') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const pool = getPool();
      const u = await pool.query('SELECT is_premium FROM arena_users WHERE id = $1', [user.id]);
      if (u.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      if (u.rows[0].is_premium) return res.status(409).json({ error: 'Already premium!' });

      // Create a pending premium payment record
      const payment = await pool.query(
        `INSERT INTO arena_payouts (user_id, amount, momo_number, network, status) 
         VALUES ($1, $2, 'PREMIUM_UPGRADE', 'MTN', 'pending_upgrade') RETURNING id`,
        [user.id, PREMIUM_PRICE]
      ).catch(async () => {
        // If status column doesn't accept 'pending_upgrade', just check
        return { rows: [{ id: 0 }] };
      });

      // Send notification to owner
      try {
        const botToken = process.env.TELEGRAM_BOT_TOKEN;
        const chatId = process.env.TELEGRAM_CHAT_ID;
        if (botToken && chatId) {
          const userInfo = await pool.query('SELECT name, whatsapp, momo FROM arena_users WHERE id = $1', [user.id]);
          const ud = userInfo.rows[0];
          await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId, parse_mode: 'HTML',
              text: `👑 <b>Premium Upgrade Request!</b>\n\n👤 ${ud.name}\n📱 ${ud.whatsapp}\n💰 MoMo: ${ud.momo}\n💵 Amount: GH₵${PREMIUM_PRICE}\n\nVerify MoMo payment and approve via admin panel.`
            })
          });
        }
      } catch (_) {}

      return res.json({
        success: true,
        message: 'Premium upgrade initiated! Send GH₵50 to 0599931348 (MTN MoMo) and the admin will verify your payment.',
        paymentId: payment.rows[0].id,
        price: PREMIUM_PRICE,
        momoNumber: '0599931348',
        network: 'MTN',
      });
    } catch (err) {
      console.error('[premium upgrade]', err.message);
      return res.status(500).json({ error: 'Server error' });
    }
  }

  // POST /api/premium/check — check if upgrade was approved
  if (action === 'check' && req.method === 'POST') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const pool = getPool();
      const u = await pool.query('SELECT is_premium, premium_paid_at FROM arena_users WHERE id = $1', [user.id]);
      if (u.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      return res.json({
        isPremium: u.rows[0].is_premium,
        premiumPaidAt: u.rows[0].premium_paid_at,
      });
    } catch (err) {
      return res.status(500).json({ error: 'Server error' });
    }
  }

  return res.status(404).json({ error: 'Unknown premium action' });
};
