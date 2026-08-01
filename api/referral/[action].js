const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');
const { applyCors } = require('../_lib/cors');
const { ensureSchema } = require('../_lib/migrate');

const REFERRAL_REWARD = 2.00;  // GH₵2 per referral who signs up
const REFERRER_DAILY_LIMIT = 5; // max 5 referrals per day

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  await ensureSchema(getPool());
  const action = req.query.action;

  // GET /api/referral/info — get user's referral code, stats
  if (action === 'info' && req.method === 'GET') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const pool = getPool();
      const u = await pool.query('SELECT referral_code, is_premium FROM arena_users WHERE id = $1', [user.id]);
      if (u.rows.length === 0) return res.status(404).json({ error: 'User not found' });

      // Ensure referral code exists
      let referralCode = u.rows[0].referral_code;
      if (!referralCode) {
        referralCode = 'ARENA' + user.id;
        await pool.query('UPDATE arena_users SET referral_code = $1 WHERE id = $2', [referralCode, user.id]);
      }

      // Get referral stats
      const stats = await pool.query(
        `SELECT COUNT(*) as total, 
                COUNT(*) FILTER (WHERE reward_given = true) as rewarded,
                COUNT(*) FILTER (WHERE created_at >= CURRENT_DATE) as today
         FROM arena_referrals WHERE referrer_id = $1`,
        [user.id]
      );

      const recentReferrals = await pool.query(
        `SELECT r.created_at, u.name as referred_name
         FROM arena_referrals r JOIN arena_users u ON r.referred_id = u.id
         WHERE r.referrer_id = $1 ORDER BY r.created_at DESC LIMIT 10`,
        [user.id]
      ).catch(() => ({ rows: [] }));

      return res.json({
        referralCode,
        referralLink: `https://ideaarena.vercel.app/signup?ref=${referralCode}`,
        totalReferrals: parseInt(stats.rows[0]?.total || 0),
        rewardedReferrals: parseInt(stats.rows[0]?.rewarded || 0),
        todayReferrals: parseInt(stats.rows[0]?.today || 0),
        dailyLimit: REFERRER_DAILY_LIMIT,
        rewardPerReferral: REFERRAL_REWARD,
        recentReferrals: recentReferrals.rows.map(r => ({ name: r.referred_name, date: r.created_at })),
      });
    } catch (err) {
      console.error('[referral info]', err.message);
      return res.status(500).json({ error: 'Server error' });
    }
  }

  // POST /api/referral/share — track a share action (reward for sharing)
  if (action === 'share' && req.method === 'POST') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const pool = getPool();
      const today = new Date().toISOString().split('T')[0];
      
      // Check if already shared today
      const alreadyShared = await pool.query(
        `SELECT id FROM arena_earn_log WHERE user_id = $1 AND task_type = 'social_share' AND created_at >= $2`,
        [user.id, today]
      ).catch(() => ({ rows: [] }));

      if (alreadyShared.rows.length > 0) {
        return res.status(409).json({ error: 'Already shared today — come back tomorrow!' });
      }

      // Log and reward
      const reward = 0.15;
      await pool.query(
        `INSERT INTO arena_earn_log (user_id, task_id, task_type, reward, created_at) VALUES ($1, $2, $3, $4, NOW())`,
        [user.id, 'share_' + today, 'social_share', reward]
      ).catch(async (e) => {
        if (e.message.includes('relation')) {
          await pool.query(`CREATE TABLE IF NOT EXISTS arena_earn_log (
            id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, task_id VARCHAR(100) NOT NULL,
            task_type VARCHAR(20) NOT NULL, reward DECIMAL(10,2) NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW()
          )`);
          await pool.query(`INSERT INTO arena_earn_log (user_id, task_id, task_type, reward, created_at) VALUES ($1, $2, $3, $4, NOW())`, [user.id, 'share_' + today, 'social_share', reward]);
        }
      });

      await pool.query(
        `UPDATE arena_users SET cash_balance = cash_balance + $2, lifetime_earned = COALESCE(lifetime_earned, 0) + $2, points = points + $3 WHERE id = $1`,
        [user.id, reward, 2]
      );

      return res.json({ success: true, reward, message: `You earned GH₵${reward.toFixed(2)} for sharing! 🎉` });
    } catch (err) {
      return res.status(500).json({ error: 'Server error' });
    }
  }

  return res.status(404).json({ error: 'Unknown referral action' });
};
