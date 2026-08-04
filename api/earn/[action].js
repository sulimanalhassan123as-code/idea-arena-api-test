const { getPool } = require('../_lib/db')
const { logCompetitionScore } = require('../_lib/competition');
const { getAuthUser } = require('../_lib/auth');
const { applyCors } = require('../_lib/cors');

// Reward rates (free users)
const REWARDS = {
  ad_watch: 0.15,    // Reduced from 0.20 to 0.15
  app_test: 0.40,    // Reduced from 0.50 to 0.40
  social_share: 0.15, // Share with friends
  daily_login: 0.10,  // Daily login bonus
  guided_tour: 0.30, // Website guided tour
};

// Premium multiplier
const PREMIUM_MULTIPLIER = 1.5;

// Daily limits (free users)
const DAILY_LIMITS = {
  ad_watch: 10,
  app_test: 5,
  social_share: 1,
  daily_login: 1,
  guided_tour: 3,
};

// Premium daily limits (higher)
const PREMIUM_LIMITS = {
  ad_watch: 20,
  app_test: 10,
  social_share: 3,
  daily_login: 1,
  guided_tour: 5,
};

// Sample tasks
const SAMPLE_TASKS = {
  ad_watch: [
    { id: 'ad_1', type: 'ad_watch', title: 'Never Hide VIP — Premium Access', sponsor: 'Never Hide', emoji: '👑', duration: 15, reward: 0.15 },
    { id: 'ad_2', type: 'ad_watch', title: 'SecureCheck — Free Security Scan', sponsor: 'SecureCheck AI', emoji: '🛡️', duration: 15, reward: 0.15 },
    { id: 'ad_3', type: 'ad_watch', title: 'MTN MoMo — Send Money Instantly', sponsor: 'MTN Ghana', emoji: '📱', duration: 20, reward: 0.20 },
    { id: 'ad_4', type: 'ad_watch', title: 'Suleiman Play Store — Apps & Games', sponsor: 'Play Store', emoji: '🎮', duration: 15, reward: 0.15 },
    { id: 'ad_5', type: 'ad_watch', title: 'Idea Arena — Submit & Earn', sponsor: 'Idea Arena', emoji: '💡', duration: 15, reward: 0.15 },
    { id: 'ad_6', type: 'ad_watch', title: 'The Prophets Timeline — Ramadan App', sponsor: 'Prophets', emoji: '🕌', duration: 15, reward: 0.15 },
  ],
  app_test: [
    { id: 'app_1', type: 'app_test', title: 'Test SecureCheck Security Scanner', description: 'Visit and try the free URL scanner', url: 'https://securecheck-ui.vercel.app', emoji: '🛡️', reward: 0.40 },
    { id: 'app_2', type: 'app_test', title: 'Explore Never Hide VIP Hub', description: 'Browse premium digital content', url: 'https://neverhide-vip.vercel.app', emoji: '👑', reward: 0.40 },
    { id: 'app_3', type: 'app_test', title: 'Try Suleiman Play Store', description: 'Download and test free apps', url: 'https://play.suleiman.store', emoji: '🎮', reward: 0.40 },
  ],
  guided_tour: [
    { id: 'tour_1', type: 'guided_tour', title: 'How Idea Arena Works — Full Tour', description: 'Learn the complete earning system', url: 'https://ideaarena.vercel.app', emoji: '🗺️', reward: 0.30, duration: 30 },
    { id: 'tour_2', type: 'guided_tour', title: 'SecureCheck — How to Scan Any Website', description: 'See how security scanning works', url: 'https://securecheck-ui.vercel.app', emoji: '🔍', reward: 0.30, duration: 30 },
    { id: 'tour_3', type: 'guided_tour', title: 'Never Hide VIP — Explore Premium Features', description: 'Tour the VIP hub', url: 'https://neverhide-vip.vercel.app', emoji: '⭐', reward: 0.30, duration: 30 },
  ],
};

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  const action = req.query.action;

  // GET /api/earn/tasks — list available earning tasks
  if (action === 'tasks' && req.method === 'GET') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    
    try {
      const pool = getPool();
      const today = new Date().toISOString().split('T')[0];
      
      // Get user premium status
      const userRow = await pool.query('SELECT is_premium FROM test_arena_users WHERE id = $1', [user.id]);
      const isPremium = userRow.rows[0]?.is_premium || false;
      
      // Check daily login bonus
      const lastLogin = await pool.query('SELECT last_login_date FROM test_arena_users WHERE id = $1', [user.id]);
      const todayDate = new Date().toISOString().split('T')[0];
      const lastLoginDate = lastLogin.rows[0]?.last_login_date;
      const lastLoginStr = lastLoginDate ? new Date(lastLoginDate).toISOString().split('T')[0] : null;
      const canClaimLogin = lastLoginStr !== todayDate;
      
      // Get today's completed tasks
      const completed = await pool.query(
        `SELECT task_id, task_type FROM test_arena_earn_log WHERE user_id = $1 AND created_at >= $2`,
        [user.id, today]
      ).catch(() => ({ rows: [] }));

      const completedIds = completed.rows.map(r => r.task_id);
      
      // Filter tasks
      const filterTasks = (tasks) => tasks.filter(t => !completedIds.includes(t.id));
      const availableAds = filterTasks(SAMPLE_TASKS.ad_watch);
      const availableApps = filterTasks(SAMPLE_TASKS.app_test);
      const availableTours = filterTasks(SAMPLE_TASKS.guided_tour);

      return res.json({
        tasks: [...availableAds, ...availableApps, ...availableTours],
        completedToday: completed.rows.length,
        dailyLimits: isPremium ? PREMIUM_LIMITS : DAILY_LIMITS,
        isPremium,
        canClaimLogin,
        loginReward: isPremium ? REWARDS.daily_login * PREMIUM_MULTIPLIER : REWARDS.daily_login,
        premiumMultiplier: isPremium ? PREMIUM_MULTIPLIER : 1,
      });
    } catch (err) {
      return res.json({
        tasks: [...SAMPLE_TASKS.ad_watch, ...SAMPLE_TASKS.app_test, ...SAMPLE_TASKS.guided_tour],
        completedToday: 0,
        dailyLimits: DAILY_LIMITS,
        isPremium: false,
        canClaimLogin: false,
        loginReward: REWARDS.daily_login,
        premiumMultiplier: 1,
      });
    }
  }

  // POST /api/earn/complete — mark a task as complete and credit reward
  if (action === 'complete' && req.method === 'POST') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });

    const { taskId, taskType } = req.body || {};
    if (!taskId || !taskType) return res.status(400).json({ error: 'Missing taskId or taskType' });
    if (!REWARDS[taskType]) return res.status(400).json({ error: 'Invalid task type' });

    try {
      const pool = getPool();
      const today = new Date().toISOString().split('T')[0];
      
      // Get premium status
      const userRow = await pool.query('SELECT is_premium FROM test_arena_users WHERE id = $1', [user.id]);
      const isPremium = userRow.rows[0]?.is_premium || false;
      const multiplier = isPremium ? PREMIUM_MULTIPLIER : 1;
      const limits = isPremium ? PREMIUM_LIMITS : DAILY_LIMITS;
      
      let baseReward = REWARDS[taskType];
      const reward = parseFloat((baseReward * multiplier).toFixed(2));

      // Check daily limit
      const todayCount = await pool.query(
        `SELECT COUNT(*) FROM test_arena_earn_log WHERE user_id = $1 AND task_type = $2 AND created_at >= $3`,
        [user.id, taskType, today]
      ).catch(() => ({ rows: [{ count: 0 }] }));

      if (parseInt(todayCount.rows[0].count) >= limits[taskType]) {
        return res.status(429).json({ error: `Daily limit reached for ${taskType.replace(/_/g, ' ')}` });
      }

      // Check if already completed today
      const alreadyDone = await pool.query(
        `SELECT id FROM test_arena_earn_log WHERE user_id = $1 AND task_id = $2 AND created_at >= $3`,
        [user.id, taskId, today]
      ).catch(() => ({ rows: [] }));

      if (alreadyDone.rows.length > 0) {
        return res.status(409).json({ error: 'Task already completed today' });
      }

      // Log the completion
      await pool.query(
        `INSERT INTO test_arena_earn_log (user_id, task_id, task_type, reward, created_at) VALUES ($1, $2, $3, $4, NOW())`,
        [user.id, taskId, taskType, reward]
      ).catch(async (e) => {
        if (e.code === '42P01' || e.message.includes('relation')) {
          await pool.query(`CREATE TABLE IF NOT EXISTS test_arena_earn_log (
            id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, task_id VARCHAR(100) NOT NULL,
            task_type VARCHAR(20) NOT NULL, reward DECIMAL(10,2) NOT NULL, created_at TIMESTAMPTZ DEFAULT NOW()
          )`);
          await pool.query(`INSERT INTO test_arena_earn_log (user_id, task_id, task_type, reward, created_at) VALUES ($1, $2, $3, $4, NOW())`, [user.id, taskId, taskType, reward]);
        } else { throw e; }
      });

      // Credit the user
      await pool.query(
        `UPDATE test_arena_users SET cash_balance = cash_balance + $2, lifetime_earned = COALESCE(lifetime_earned, 0) + $2, points = points + $3 WHERE id = $1`,
        [user.id, reward, Math.floor(reward * 10)]
      );

      return res.json({
        success: true,
        reward,
        isPremium,
        message: `You earned GH₵${reward.toFixed(2)}!${isPremium ? ' (Premium 1.5x bonus!)' : ''} 🎉`,
      });
    } catch (err) {
      console.error('Earn complete error:', err.message);
      return res.status(500).json({ error: 'Failed to complete task' });
    }
  }

  // POST /api/earn/daily-login — claim daily login bonus
  if (action === 'daily-login' && req.method === 'POST') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const pool = getPool();
      const today = new Date().toISOString().split('T')[0];
      
      // Check if already claimed today
      const u = await pool.query('SELECT last_login_date, is_premium, daily_login_streak FROM test_arena_users WHERE id = $1', [user.id]);
      if (u.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      
      const lastDate = u.rows[0].last_login_date;
      const lastDateStr = lastDate ? new Date(lastDate).toISOString().split('T')[0] : null;
      if (lastDateStr === today) {
        return res.status(409).json({ error: 'Already claimed today!' });
      }
      
      // Secondary dedup check — verify no daily_login entry exists for today
      const alreadyClaimed = await pool.query(
        `SELECT id FROM test_arena_earn_log WHERE user_id = $1 AND task_type = 'daily_login' AND task_id = $2`,
        [user.id, 'login_' + today]
      ).catch(() => ({ rows: [] }));
      if (alreadyClaimed.rows.length > 0) {
        // Fix the last_login_date too in case it's stale
        await pool.query('UPDATE test_arena_users SET last_login_date = CURRENT_DATE WHERE id = $1', [user.id]).catch(() => {});
        return res.status(409).json({ error: 'Already claimed today!' });
      }

      const isPremium = u.rows[0].is_premium || false;
      const multiplier = isPremium ? PREMIUM_MULTIPLIER : 1;
      const reward = parseFloat((REWARDS.daily_login * multiplier).toFixed(2));
      await logCompetitionScore(user.id, 'daily_login', 1, `Daily login bonus: ${reward} pts`);
      const newStreak = (u.rows[0].daily_login_streak || 0) + 1;

      // Update login date and streak
      await pool.query(
        `UPDATE test_arena_users SET last_login_date = CURRENT_DATE, daily_login_streak = $2, cash_balance = cash_balance + $3, lifetime_earned = COALESCE(lifetime_earned, 0) + $3, points = points + $4 WHERE id = $1`,
        [user.id, newStreak, reward, Math.floor(reward * 10)]
      );

      // Log it
      await pool.query(
        `INSERT INTO test_arena_earn_log (user_id, task_id, task_type, reward, created_at) VALUES ($1, $2, 'daily_login', $3, NOW())`,
        [user.id, 'login_' + today, reward]
      ).catch(() => {});

      return res.json({
        success: true,
        reward,
        streak: newStreak,
        message: `Daily login bonus: GH₵${reward.toFixed(2)}! 🔥 ${newStreak} day streak!`,
      });
    } catch (err) {
      return res.status(500).json({ error: 'Server error' });
    }
  }

  return res.status(404).json({ error: 'Unknown earn action' });
};
