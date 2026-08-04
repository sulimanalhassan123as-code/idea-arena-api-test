async function ensureAdsTable(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS test_arena_ads (
      id SERIAL PRIMARY KEY,
      sponsor_name TEXT NOT NULL,
      title TEXT NOT NULL,
      image_url TEXT,
      description TEXT,
      target_url TEXT NOT NULL,
      placement TEXT NOT NULL DEFAULT 'dashboard',
      active BOOLEAN NOT NULL DEFAULT true,
      impressions INTEGER NOT NULL DEFAULT 0,
      clicks INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
  // Safely add new columns to existing tables
  await pool.query(`ALTER TABLE test_arena_ads ADD COLUMN IF NOT EXISTS description TEXT`).catch(() => {});
  await pool.query(`ALTER TABLE test_arena_ads ALTER COLUMN image_url DROP NOT NULL`).catch(() => {});
}

module.exports = { ensureAdsTable };
