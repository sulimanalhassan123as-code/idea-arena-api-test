const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');
const { applyCors } = require('../_lib/cors');

// Reward rates
const REWARDS = {
  ad_watch: 0.20,  // GH₵0.20 per ad watched
  app_test: 0.50,  // GH₵0.50 per app tested
};

// Daily limits per user
const DAILY_LIMITS = {
  ad_watch: 10,   // max 10 ads per day
  app_test: 5,    // max 5 app tests per day
};

// Sample tasks (in production these would come from DB/partners)
const SAMPLE_TASKS = {
  ad_watch: [
    { id: 'ad_1', type: 'ad_watch', title: 'Never Hide VIP — Premium Access', sponsor: 'Never Hide', emoji: '👑', duration: 15, reward: 0.20 },
    { id: 'ad_2', type: 'ad_watch', title: 'SecureCheck — Free Security Scan', sponsor: 'SecureCheck AI', emoji: '🛡️', duration: 15, reward: 0.20 },
    { id: 'ad_3', type: 'ad_watch', title: 'MTN MoMo — Send Money Instantly', sponsor: 'MTN Ghana', emoji: '📱', duration: 20, reward: 0.25 },
    { id: 'ad_4', type: 'ad_watch', title: 'Suleiman Play Store — Apps & Games', sponsor: 'Play Store', emoji: '🎮', duration: 15, reward: 0.20 },
    { id: 'ad_5', type: 'ad_watch', title: 'Idea Arena — Submit & Earn', sponsor: 'Idea Arena', emoji: '💡', duration: 15, reward: 0.20 },
  ],
  app_test: [
    { id: 'app_1', type: 'app_test', title: 'Test SecureCheck Security Scanner', description: 'Visit and try the free URL scanner', url: 'https://securecheck-ui.vercel.app', emoji: '🛡️', reward: 0.50 },
    { id: 'app_2', type: 'app_test', title: 'Explore Never Hide VIP Hub', description: 'Browse premium digital content', url: 'https://neverhide-vip.vercel.app', emoji: '👑', reward: 0.50 },
    { id: 'app_3', type: 'app_test', title: 'Try Suleiman Play Store', description: 'Download and test free apps', url: 'https://play.suleiman.store', emoji: '🎮', reward: 0.50 },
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
      // Get today's completed tasks for this user
      const today = new Date().toISOString().split('T')[0];
      const completed = await pool.query(
        `SELECT task_id, task_type, created_at FROM arena_earn_log 
         WHERE user_id = $1 AND created_at >= $2`,
        [user.id, today]
      ).catch(() => ({ rows: [] }));

      const completedIds = completed.rows.map(r => r.task_id);
      
      // Filter out completed tasks
      const availableAds = SAMPLE_TASKS.ad_watch.filter(t => !completedIds.includes(t.id));
      const availableApps = SAMPLE_TASKS.app_test.filter(t => !completedIds.includes(t.id));

      return res.json({
        tasks: [...availableAds, ...availableApps],
        completedToday: completed.rows.length,
        dailyLimits: DAILY_LIMITS,
      });
    } catch (err) {
      // If table doesn't exist, just return all tasks
      return res.json({
        tasks: [...SAMPLE_TASKS.ad_watch, ...SAMPLE_TASKS.app_test],
        completedToday: 0,
        dailyLimits: DAILY_LIMITS,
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
      const reward = REWARDS[taskType];

      // Check daily limit
      const todayCount = await pool.query(
        `SELECT COUNT(*) FROM arena_earn_log 
         WHERE user_id = $1 AND task_type = $2 AND created_at >= $3`,
        [user.id, taskType, today]
      ).catch(() => ({ rows: [{ count: 0 }] }));

      if (parseInt(todayCount.rows[0].count) >= DAILY_LIMITS[taskType]) {
        return res.status(429).json({ error: `Daily limit reached for ${taskType === 'ad_watch' ? 'ad watching' : 'app testing'}` });
      }

      // Check if already completed today
      const alreadyDone = await pool.query(
        `SELECT id FROM arena_earn_log 
         WHERE user_id = $1 AND task_id = $2 AND created_at >= $3`,
        [user.id, taskId, today]
      ).catch(() => ({ rows: [] }));

      if (alreadyDone.rows.length > 0) {
        return res.status(409).json({ error: 'Task already completed today' });
      }

      // Log the completion
      await pool.query(
        `INSERT INTO arena_earn_log (user_id, task_id, task_type, reward, created_at)
         VALUES ($1, $2, $3, $4, NOW())`,
        [user.id, taskId, taskType, reward]
      ).catch(async (e) => {
        // Table doesn't exist - create it
        if (e.code === '42P01' || e.message.includes('relation')) {
          await pool.query(
            `CREATE TABLE IF NOT EXISTS arena_earn_log (
              id SERIAL PRIMARY KEY,
              user_id UUID NOT NULL,
              task_id VARCHAR(100) NOT NULL,
              task_type VARCHAR(20) NOT NULL,
              reward DECIMAL(10,2) NOT NULL,
              created_at TIMESTAMPTZ DEFAULT NOW()
            )`
          );
          await pool.query(
            `INSERT INTO arena_earn_log (user_id, task_id, task_type, reward, created_at)
             VALUES ($1, $2, $3, $4, NOW())`,
            [user.id, taskId, taskType, reward]
          );
        } else {
          throw e;
        }
      });

      // Credit the user's balance
      await pool.query(
        `UPDATE arena_users 
         SET cash_balance = cash_balance + $2,
             lifetime_earned = COALESCE(lifetime_earned, 0) + $2,
             points = points + $3
         WHERE id = $1`,
        [user.id, reward, Math.floor(reward * 10)]
      );

      return res.json({
        success: true,
        reward,
        message: `You earned GH₵${reward.toFixed(2)}!`,
      });
    } catch (err) {
      console.error('Earn complete error:', err.message);
      return res.status(500).json({ error: 'Failed to complete task. Please try again.' });
    }
  }

  return res.status(404).json({ error: 'Unknown earn action' });
};
