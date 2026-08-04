const { getPool } = require('../_lib/db');
const { signToken, hashPassword, comparePassword, getAuthUser, extractFingerprint } = require('../_lib/auth');
const { applyCors } = require('../_lib/cors');
const { checkLoginRateLimit, sanitizeInput } = require('../_lib/security');
const { isBotRequest, checkSignupRateLimit, getClientIp } = require('../_lib/botprotection');
const { ensureSchema } = require('../_lib/migrate');

const WELCOME_BONUS = 5.00; // GH₵5 welcome bonus — granted ONCE at signup only, never at login

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  
  const pool = getPool();
  await ensureSchema(pool);
  await pool.query(`ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS welcome_bonus_claimed BOOLEAN DEFAULT FALSE`).catch(() => {});
  
  const action = req.query.action || (req.url?.split('/').pop()?.split('?')[0]);
  
  if (action === 'signup' && req.method === 'POST') {
    try {
      const { name, whatsapp, momo, password } = req.body;
      const clientIp = getClientIp(req);
      if (isBotRequest(req)) return res.status(403).json({ error: 'Access denied' });
      const signupLimit = checkSignupRateLimit(clientIp);
      if (!signupLimit.allowed) return res.status(429).json({ error: 'Too many signups from this device. Try again later.' });
      if (!name || !whatsapp || !momo || !password) return res.status(400).json({ error: 'All fields required' });
      if (password.length < 6) return res.status(400).json({ error: 'Password too short (min 6 chars)' });
      if (name.length > 50) return res.status(400).json({ error: 'Name too long' });
      if (whatsapp.length > 15 || momo.length > 15) return res.status(400).json({ error: 'Invalid phone number' });
      if (!/^\d+$/.test(whatsapp) || !/^\d+$/.test(momo)) return res.status(400).json({ error: 'Phone numbers must be digits only' });
      
      const fp = extractFingerprint(req);
      
      const dup = await pool.query('SELECT id FROM test_arena_users WHERE fingerprint_hash = $1 OR whatsapp = $2 OR momo = $3', [fp.hash, whatsapp, momo]);
      if (dup.rows.length > 0) return res.status(409).json({ error: 'Account already exists. Please login.' });
      
      // Create user WITH welcome bonus (granted exactly once at signup)
      // Do NOT include welcome_bonus_claimed in INSERT — column may not exist yet
      const result = await pool.query(
        `INSERT INTO test_arena_users (name, whatsapp, momo, password_hash, fingerprint_hash, device_info, ip_address, cash_balance, lifetime_earned)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$8) RETURNING id, name, whatsapp, momo, rank, xp, points, cash_balance, status`,
        [sanitizeInput(name, 50), whatsapp, momo, hashPassword(password), fp.hash, JSON.stringify(fp.raw), fp.ip, WELCOME_BONUS]
      );
      const u = result.rows[0];

      // Log the welcome bonus transaction + mark as claimed (resilient if column missing)
      try {
        await pool.query(
          `INSERT INTO test_arena_transactions (user_id, type, description, amount, points, status) VALUES ($1,$2,$3,$4,0,$5)`,
          [u.id, 'bonus', '🎁 Welcome Bonus (unlocks at GH₵150 withdrawal threshold)', WELCOME_BONUS, 'locked']
        );
        // Mark welcome bonus as claimed — try to set the flag (may fail if column doesn't exist)
        await pool.query('UPDATE test_arena_users SET welcome_bonus_claimed = TRUE WHERE id = $1', [u.id]).catch(() => {});
      } catch (_) {}

      // Send Telegram notification
      try {
        const botToken = process.env.TELEGRAM_BOT_TOKEN;
        const chatId = process.env.TELEGRAM_CHAT_ID;
        if (botToken && chatId) {
          const safeName = (u.name || 'Unknown').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, parse_mode: 'HTML',
              text: `🎉 <b>New User Registration!</b>\n\n👤 ${safeName}\n📱 WhatsApp: ${u.whatsapp}\n💰 MoMo: ${u.momo}\n📊 Rank: ${u.rank}\n🎁 Welcome bonus: GH₵${WELCOME_BONUS} (locked)\n\nTotal users growing! 📈` })
          });
        }
      } catch (_) {}
      
      // Process referral code if provided
      const referralCode = req.body.referralCode;
      if (referralCode && typeof referralCode === 'string' && referralCode.length <= 20) {
        try {
          const referrer = await pool.query('SELECT id FROM test_arena_users WHERE referral_code = $1', [referralCode]);
          if (referrer.rows.length > 0 && referrer.rows[0].id !== u.id) {
            const referrerId = referrer.rows[0].id;
            await pool.query('UPDATE test_arena_users SET referred_by = $1 WHERE id = $2', [referrerId, u.id]);
            await pool.query('INSERT INTO test_arena_referrals (referrer_id, referred_id, reward_given) VALUES ($1, $2, true)', [referrerId, u.id]);
            await pool.query('UPDATE test_arena_users SET cash_balance = cash_balance + $1, lifetime_earned = COALESCE(lifetime_earned, 0) + $1, points = points + 20 WHERE id = $2', [2.00, referrerId]);
            await pool.query('INSERT INTO test_arena_transactions (user_id, type, description, amount, points, status) VALUES ($1, $2, $3, $4, 20, $5)', [referrerId, 'referral', 'Referral bonus - new user signup', 2.00, 'completed']);
          }
        } catch (refErr) { console.error('Referral error:', refErr.message); }
      }

      res.status(201).json({
        token: signToken({ id: u.id, name: u.name, role: 'user' }),
        user: { id: u.id, name: u.name, whatsapp: u.whatsapp, momo: u.momo, rank: u.rank, xp: u.xp, points: u.points, cashBalance: parseFloat(u.cash_balance), status: u.status, welcomeBonus: WELCOME_BONUS },
      });
    } catch (err) {
      console.error('[signup]', err.message);
      if (err.code === '23505') res.status(409).json({ error: 'Account already exists' });
      else res.status(500).json({ error: 'Server error: ' + err.message });
    }
    return;
  }
  
  if (action === 'login' && req.method === 'POST') {
    const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
    const rateCheck = checkLoginRateLimit(ip);
    if (!rateCheck.allowed) return res.status(429).json({ error: `Too many login attempts. Try again in ${rateCheck.retryAfter}s` });
    try {
      const { identifier, whatsapp, password } = req.body;
      const phone = identifier || whatsapp;
      if (isBotRequest(req)) return res.status(403).json({ error: 'Access denied' });
      if (!phone || !password) return res.status(400).json({ error: 'Phone and password required' });
      
      const result = await pool.query('SELECT * FROM test_arena_users WHERE whatsapp = $1 OR momo = $1', [phone]);
      if (result.rows.length === 0) return res.status(401).json({ error: 'Account not found. Please sign up.' });
      
      const user = result.rows[0];
      if (user.status === 'suspended' && user.suspended_until && new Date(user.suspended_until) > new Date()) {
        return res.status(403).json({ error: `Suspended until ${new Date(user.suspended_until).toLocaleString()}` });
      }
      if (user.status === 'suspended' && user.suspended_until && new Date(user.suspended_until) <= new Date()) {
        await pool.query('UPDATE test_arena_users SET status = $1, suspended_until = NULL WHERE id = $2', ['active', user.id]);
        user.status = 'active';
      }
      if (user.status === 'banned') return res.status(403).json({ error: 'Account permanently banned' });
      
      const mustReset = user.must_reset_password;
      if (mustReset) return res.status(403).json({ error: 'PASSWORD_RESET_REQUIRED', mustReset: true, userId: user.id });
      if (!comparePassword(password, user.password_hash)) return res.status(401).json({ error: 'Wrong password' });
      
      const fp = extractFingerprint(req);
      await pool.query('UPDATE test_arena_users SET ip_address = $1, updated_at = NOW() WHERE id = $2', [fp.ip, user.id]);

      // ===== WELCOME BONUS MONITORING (login-time check) =====
      // Check if user already received welcome bonus. If not (old users who
      // signed up before the bonus feature), grant it retroactively ONCE.
      // If already claimed, NEVER grant again — prevents duplicate bonuses.
      // Resilient: if welcome_bonus_claimed column doesn't exist, use transaction
      // history as fallback to check if bonus was already given.
      try {
        // Try column-based check first
        let alreadyClaimed = false;
        try {
          const bonusCheck = await pool.query(
            'SELECT welcome_bonus_claimed FROM test_arena_users WHERE id = $1', [user.id]
          );
          alreadyClaimed = bonusCheck.rows[0]?.welcome_bonus_claimed === true;
        } catch (colErr) {
          // Column doesn't exist — fall back to transaction history check
          const txCheck = await pool.query(
            `SELECT id FROM test_arena_transactions WHERE user_id = $1 AND type = 'bonus' AND description LIKE '%Welcome Bonus%' LIMIT 1`,
            [user.id]
          );
          alreadyClaimed = txCheck.rows.length > 0;
        }
        
        if (!alreadyClaimed) {
          // Old user who never got welcome bonus — grant it now (once)
          await pool.query(
            `UPDATE test_arena_users SET cash_balance = cash_balance + $1, lifetime_earned = COALESCE(lifetime_earned, 0) + $1 WHERE id = $2`,
            [WELCOME_BONUS, user.id]
          );
          await pool.query(
            `INSERT INTO test_arena_transactions (user_id, type, description, amount, points, status) VALUES ($1, $2, $3, $4, 0, $5)`,
            [user.id, 'bonus', '🎁 Welcome Bonus (retroactive — granted on first login after feature launch)', WELCOME_BONUS, 'locked']
          );
          // Try to set the flag (may fail if column doesn't exist — that's OK)
          await pool.query('UPDATE test_arena_users SET welcome_bonus_claimed = TRUE WHERE id = $1', [user.id]).catch(() => {});
          console.log(`[welcome-bonus] Retroactive grant for user ${user.id} (${user.name})`);
        }
        // If alreadyClaimed === true, do nothing — bonus was already granted at signup. No duplicates.
      } catch (bonusErr) {
        console.error('[welcome-bonus] Monitoring error:', bonusErr.message);
        // Non-fatal — login should still succeed
      }

      // Refresh user balance after potential retroactive bonus
      const refreshedUser = await pool.query('SELECT cash_balance, lifetime_earned FROM test_arena_users WHERE id = $1', [user.id]);
      const freshBal = parseFloat(refreshedUser.rows[0]?.cash_balance || user.cash_balance);
      const freshEarned = parseFloat(refreshedUser.rows[0]?.lifetime_earned || user.lifetime_earned || 0);

      try {
        const botToken = process.env.TELEGRAM_BOT_TOKEN;
        const chatId = process.env.TELEGRAM_CHAT_ID;
        if (botToken && chatId) {
          const safeName = (user.name || 'Unknown').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
          await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, parse_mode: 'HTML',
              text: `🔐 <b>User Login</b>\n\n👤 ${safeName}\n📱 ${user.whatsapp}\n💰 Balance: GH₵${freshBal.toFixed(2)}\n📊 Rank: ${user.rank}` })
          });
        }
      } catch (_) {}

      res.json({
        token: signToken({ id: user.id, name: user.name, role: 'user' }),
        user: { id: user.id, name: user.name, whatsapp: user.whatsapp, momo: user.momo, rank: user.rank, xp: user.xp || 0, points: user.points || 0, cashBalance: freshBal, lifetimeEarned: freshEarned, lifetimeCashout: parseFloat(user.lifetime_cashout || 0), status: user.status },
      });
    } catch (err) {
      console.error('[login]', err.message);
      res.status(500).json({ error: 'Server error: ' + err.message });
    }
    return;
  }
  
  if (action === 'me') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const result = await pool.query('SELECT id, name, whatsapp, momo, rank, xp, points, cash_balance, lifetime_earned, lifetime_cashout, status, max_submissions_daily FROM test_arena_users WHERE id = $1', [user.id]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      const u = result.rows[0];
      res.json({ id: u.id, name: u.name, whatsapp: u.whatsapp, momo: u.momo, rank: u.rank, xp: u.xp || 0, points: u.points || 0, cashBalance: parseFloat(u.cash_balance), lifetimeEarned: parseFloat(u.lifetime_earned || 0), lifetimeCashout: parseFloat(u.lifetime_cashout || 0), status: u.status, maxSubmissionsDaily: u.max_submissions_daily || 3 });
    } catch (err) { res.status(500).json({ error: 'Server error' }); }
    return;
  }
  
  res.status(404).json({ error: 'Unknown auth endpoint' });
};
