// _lib/migrate.js — auto-migration, runs once per cold start
let migrated = false;

async function ensureSchema(pool) {
  if (migrated) return;
  migrated = true;
  try {
    // Create tables if they don't exist
    await pool.query(`
      CREATE TABLE IF NOT EXISTS test_arena_admins (
        id SERIAL PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS test_arena_users (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        whatsapp TEXT UNIQUE NOT NULL,
        momo TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        fingerprint_hash TEXT,
        device_info TEXT,
        ip_address TEXT,
        rank TEXT DEFAULT 'Bronze',
        points INTEGER DEFAULT 0,
        xp INTEGER DEFAULT 0,
        cash_balance NUMERIC(10,2) DEFAULT 0,
        lifetime_earned NUMERIC(10,2) DEFAULT 0,
        lifetime_cashout NUMERIC(10,2) DEFAULT 0,
        status TEXT DEFAULT 'active',
        offenses INTEGER DEFAULT 0,
        suspended_until TIMESTAMPTZ,
        must_reset_password BOOLEAN DEFAULT FALSE,
        max_submissions_daily INTEGER DEFAULT 3,
        joined_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW(),
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS test_arena_ideas (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES test_arena_users(id),
        category TEXT NOT NULL,
        problem TEXT NOT NULL,
        solution TEXT NOT NULL,
        revenue TEXT,
        cost TEXT,
        ai_score NUMERIC(5,2),
        ai_detection TEXT DEFAULT 'human',
        detection_confidence NUMERIC(5,2),
        status TEXT DEFAULT 'pending',
        points_awarded INTEGER DEFAULT 0,
        cash_awarded NUMERIC(10,2) DEFAULT 0,
        submitted_at TIMESTAMPTZ DEFAULT NOW(),
        reviewed_at TIMESTAMPTZ,
        reviewed_by TEXT
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS test_arena_transactions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES test_arena_users(id),
        type TEXT NOT NULL,
        description TEXT,
        amount NUMERIC(10,2) DEFAULT 0,
        points INTEGER DEFAULT 0,
        status TEXT DEFAULT 'pending',
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS test_arena_payouts (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES test_arena_users(id),
        amount NUMERIC(10,2) NOT NULL,
        momo_number TEXT NOT NULL,
        network TEXT DEFAULT 'MTN',
        status TEXT DEFAULT 'pending',
        requested_at TIMESTAMPTZ DEFAULT NOW(),
        paid_at TIMESTAMPTZ
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS test_arena_announcements (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        body TEXT NOT NULL,
        type TEXT DEFAULT 'info',
        pinned BOOLEAN DEFAULT FALSE,
        is_active BOOLEAN DEFAULT TRUE,
        expires_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS idea_vault (
        id SERIAL PRIMARY KEY,
        title TEXT NOT NULL,
        summary TEXT NOT NULL,
        category TEXT,
        vault_status TEXT DEFAULT 'available',
        added_at TIMESTAMPTZ DEFAULT NOW(),
        updated_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    // Add missing columns to existing tables (safe — ADD COLUMN IF NOT EXISTS)
    const alterCols = [
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS xp INTEGER DEFAULT 0`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS rank TEXT DEFAULT 'Bronze'`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS points INTEGER DEFAULT 0`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS lifetime_cashout NUMERIC(10,2) DEFAULT 0`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS must_reset_password BOOLEAN DEFAULT FALSE`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS max_submissions_daily INTEGER DEFAULT 3`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS offenses INTEGER DEFAULT 0`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS suspended_until TIMESTAMPTZ`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS fingerprint_hash TEXT`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS joined_at TIMESTAMPTZ DEFAULT NOW()`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS device_info TEXT`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS ip_address TEXT`,
      `ALTER TABLE test_arena_ideas ADD COLUMN IF NOT EXISTS points_awarded INTEGER DEFAULT 0`,
      `ALTER TABLE test_arena_ideas ADD COLUMN IF NOT EXISTS cash_awarded NUMERIC(10,2) DEFAULT 0`,
      `ALTER TABLE test_arena_ideas ADD COLUMN IF NOT EXISTS ai_score NUMERIC(5,2)`,
      `ALTER TABLE test_arena_ideas ADD COLUMN IF NOT EXISTS ai_detection TEXT DEFAULT 'human'`,
      `ALTER TABLE test_arena_ideas ADD COLUMN IF NOT EXISTS detection_confidence NUMERIC(5,2)`,
    ];

    for (const sql of alterCols) {
      await pool.query(sql).catch(() => {}); // ignore errors per column
    }

    // Seed default admin if none exists
    const adminCheck = await pool.query('SELECT id FROM test_arena_admins LIMIT 1');
    if (adminCheck.rows.length === 0) {
      const bcrypt = require('bcryptjs');
      const hash = bcrypt.hashSync('Never12345000', 10);
      await pool.query(`INSERT INTO test_arena_admins (username, password_hash) VALUES ('admin', $1) ON CONFLICT DO NOTHING`, [hash]);
    }

  } catch (err) {
    console.error('[migrate] error:', err.message);
    migrated = false; // retry next request
  }
}

module.exports = { ensureSchema, ensureSchemaV2 };

// Auto-run v2 after v1
const _origEnsureSchema = ensureSchema;
module.exports.ensureSchema = async function(pool) {
  await _origEnsureSchema(pool);
  await ensureSchemaV2(pool);
};

// ===== v2 MIGRATIONS — referral, premium, chat =====
async function ensureSchemaV2(pool) {
  try {
    // Add new columns to test_arena_users
    const alterColsV2 = [
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS referral_code TEXT UNIQUE`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS rank_override BOOLEAN DEFAULT FALSE`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS referred_by INTEGER REFERENCES test_arena_users(id)`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS is_premium BOOLEAN DEFAULT FALSE`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS premium_paid_at TIMESTAMPTZ`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS daily_login_streak INTEGER DEFAULT 0`,
      `ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS last_login_date DATE`,
    ];
    for (const sql of alterColsV2) {
      await pool.query(sql).catch(() => {});
    }

    // Referral tracking table
    await pool.query(`
      CREATE TABLE IF NOT EXISTS test_arena_referrals (
        id SERIAL PRIMARY KEY,
        referrer_id INTEGER REFERENCES test_arena_users(id),
        referred_id INTEGER REFERENCES test_arena_users(id),
        reward_given BOOLEAN DEFAULT FALSE,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    // Chat room messages
    await pool.query(`
      CREATE TABLE IF NOT EXISTS test_arena_chat_messages (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES test_arena_users(id),
        user_name TEXT NOT NULL,
        user_rank TEXT DEFAULT 'Bronze',
        is_premium BOOLEAN DEFAULT FALSE,
        is_owner BOOLEAN DEFAULT FALSE,
        message TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    // Generate referral codes for existing users who don't have one
    await pool.query(`
      UPDATE test_arena_users 
      SET referral_code = 'ARENA' || SUBSTRING(REPLACE(id::text, '-', ''), 1, 8) 
      WHERE referral_code IS NULL
    `).catch(() => {});

  } catch (err) {
    console.error('[migrate v2] error:', err.message);
  }
}

module.exports.ensureSchemaV2 = ensureSchemaV2;

// ===== v3 MIGRATIONS — Ranking Competition System =====
async function ensureSchemaV3(pool) {
  try {
    // Active competitions
    await pool.query(`
      CREATE TABLE IF NOT EXISTS test_arena_competitions (
        id SERIAL PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        type TEXT DEFAULT 'points',
        start_date TIMESTAMPTZ NOT NULL,
        end_date TIMESTAMPTZ NOT NULL,
        status TEXT DEFAULT 'upcoming',
        prize_pool NUMERIC(10,2) DEFAULT 0,
        prize_structure JSONB DEFAULT '[]',
        banner_color TEXT DEFAULT '#fdd835',
        is_active BOOLEAN DEFAULT TRUE,
        created_by TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    // Competition entries — tracks who's participating
    await pool.query(`
      CREATE TABLE IF NOT EXISTS test_arena_competition_entries (
        id SERIAL PRIMARY KEY,
        competition_id INTEGER REFERENCES test_arena_competitions(id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES test_arena_users(id) ON DELETE CASCADE,
        joined_at TIMESTAMPTZ DEFAULT NOW(),
        snapshot_points INTEGER DEFAULT 0,
        UNIQUE(competition_id, user_id)
      )
    `);

    // Competition score log — every point-earning event during a competition
    await pool.query(`
      CREATE TABLE IF NOT EXISTS test_arena_competition_scores (
        id SERIAL PRIMARY KEY,
        competition_id INTEGER REFERENCES test_arena_competitions(id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES test_arena_users(id) ON DELETE CASCADE,
        event_type TEXT NOT NULL,
        points INTEGER DEFAULT 0,
        description TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    // Competition winners (recorded when competition ends)
    await pool.query(`
      CREATE TABLE IF NOT EXISTS test_arena_competition_winners (
        id SERIAL PRIMARY KEY,
        competition_id INTEGER REFERENCES test_arena_competitions(id) ON DELETE CASCADE,
        user_id INTEGER REFERENCES test_arena_users(id) ON DELETE CASCADE,
        rank INTEGER NOT NULL,
        prize_amount NUMERIC(10,2) DEFAULT 0,
        status TEXT DEFAULT 'pending',
        awarded_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    // Welcome bonus dedup column
    await pool.query(`ALTER TABLE test_arena_users ADD COLUMN IF NOT EXISTS welcome_bonus_claimed BOOLEAN DEFAULT FALSE`);
  } catch (err) {
    console.error('[migrate v3] error:', err.message);
  }
}

module.exports.ensureSchemaV3 = ensureSchemaV3;

// Hook v3 after v2
const _v2Orig = module.exports.ensureSchema;
module.exports.ensureSchema = async function(pool) {
  await _v2Orig(pool);
  await ensureSchemaV3(pool);
};


