// _lib/migrate.js — auto-migration, runs once per cold start
let migrated = false;

async function ensureSchema(pool) {
  if (migrated) return;
  migrated = true;
  try {
    // Create tables if they don't exist
    await pool.query(`
      CREATE TABLE IF NOT EXISTS arena_admins (
        id SERIAL PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS arena_users (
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
      CREATE TABLE IF NOT EXISTS arena_ideas (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES arena_users(id),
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
      CREATE TABLE IF NOT EXISTS arena_transactions (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES arena_users(id),
        type TEXT NOT NULL,
        description TEXT,
        amount NUMERIC(10,2) DEFAULT 0,
        points INTEGER DEFAULT 0,
        status TEXT DEFAULT 'pending',
        created_at TIMESTAMPTZ DEFAULT NOW()
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS arena_payouts (
        id SERIAL PRIMARY KEY,
        user_id INTEGER REFERENCES arena_users(id),
        amount NUMERIC(10,2) NOT NULL,
        momo_number TEXT NOT NULL,
        network TEXT DEFAULT 'MTN',
        status TEXT DEFAULT 'pending',
        requested_at TIMESTAMPTZ DEFAULT NOW(),
        paid_at TIMESTAMPTZ
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS arena_announcements (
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
      `ALTER TABLE arena_users ADD COLUMN IF NOT EXISTS xp INTEGER DEFAULT 0`,
      `ALTER TABLE arena_users ADD COLUMN IF NOT EXISTS rank TEXT DEFAULT 'Bronze'`,
      `ALTER TABLE arena_users ADD COLUMN IF NOT EXISTS points INTEGER DEFAULT 0`,
      `ALTER TABLE arena_users ADD COLUMN IF NOT EXISTS lifetime_cashout NUMERIC(10,2) DEFAULT 0`,
      `ALTER TABLE arena_users ADD COLUMN IF NOT EXISTS must_reset_password BOOLEAN DEFAULT FALSE`,
      `ALTER TABLE arena_users ADD COLUMN IF NOT EXISTS max_submissions_daily INTEGER DEFAULT 3`,
      `ALTER TABLE arena_users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()`,
      `ALTER TABLE arena_users ADD COLUMN IF NOT EXISTS offenses INTEGER DEFAULT 0`,
      `ALTER TABLE arena_users ADD COLUMN IF NOT EXISTS suspended_until TIMESTAMPTZ`,
      `ALTER TABLE arena_users ADD COLUMN IF NOT EXISTS fingerprint_hash TEXT`,
      `ALTER TABLE arena_users ADD COLUMN IF NOT EXISTS joined_at TIMESTAMPTZ DEFAULT NOW()`,
      `ALTER TABLE arena_users ADD COLUMN IF NOT EXISTS device_info TEXT`,
      `ALTER TABLE arena_users ADD COLUMN IF NOT EXISTS ip_address TEXT`,
      `ALTER TABLE arena_ideas ADD COLUMN IF NOT EXISTS points_awarded INTEGER DEFAULT 0`,
      `ALTER TABLE arena_ideas ADD COLUMN IF NOT EXISTS cash_awarded NUMERIC(10,2) DEFAULT 0`,
      `ALTER TABLE arena_ideas ADD COLUMN IF NOT EXISTS ai_score NUMERIC(5,2)`,
      `ALTER TABLE arena_ideas ADD COLUMN IF NOT EXISTS ai_detection TEXT DEFAULT 'human'`,
      `ALTER TABLE arena_ideas ADD COLUMN IF NOT EXISTS detection_confidence NUMERIC(5,2)`,
    ];

    for (const sql of alterCols) {
      await pool.query(sql).catch(() => {}); // ignore errors per column
    }

    // Seed default admin if none exists
    const adminCheck = await pool.query('SELECT id FROM arena_admins LIMIT 1');
    if (adminCheck.rows.length === 0) {
      const bcrypt = require('bcryptjs');
      const hash = bcrypt.hashSync('neverhide123', 10);
      await pool.query(`INSERT INTO arena_admins (username, password_hash) VALUES ('admin', $1) ON CONFLICT DO NOTHING`, [hash]);
    }

  } catch (err) {
    console.error('[migrate] error:', err.message);
    migrated = false; // retry next request
  }
}

module.exports = { ensureSchema };
