async function ensureAdsTable(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS arena_ads (
      id SERIAL PRIMARY KEY,
      sponsor_name TEXT NOT NULL,
      title TEXT NOT NULL,
      image_url TEXT NOT NULL,
      target_url TEXT NOT NULL,
      placement TEXT NOT NULL DEFAULT 'dashboard',
      active BOOLEAN NOT NULL DEFAULT true,
      impressions INTEGER NOT NULL DEFAULT 0,
      clicks INTEGER NOT NULL DEFAULT 0,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
}

module.exports = { ensureAdsTable };
