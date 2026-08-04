// api/ads/[action].js — public ad serving + click tracking
// No ensureAdsTable — table already exists in DB
const { getPool } = require('../_lib/db');
const { applyCors } = require('../_lib/cors');

// Placement aliases: login/signup/landing all serve the same ad pool
const PLACEMENT_ALIASES = {
  login:   'public',
  signup:  'public',
  landing: 'public',
  public:  'public',
};

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;

  const action = req.query.action;
  const pool = getPool();

  // ── GET /api/ads/serve?placement=dashboard ──────────────────────────────
  if (action === 'serve') {
    const rawPlacement = ((req.query.placement || 'dashboard') + '').toLowerCase().trim();
    const placement = PLACEMENT_ALIASES[rawPlacement] || rawPlacement;

    try {
      const result = await pool.query(
        `SELECT id, title, description, image_url, target_url, sponsor_name
         FROM test_arena_ads
         WHERE active = true
           AND (placement = $1 OR placement = 'all')
         ORDER BY random()
         LIMIT 1`,
        [placement]
      );

      if (result.rows.length === 0) {
        // Also try dashboard as fallback so something always shows
        const fallback = await pool.query(
          `SELECT id, title, description, image_url, target_url, sponsor_name
           FROM test_arena_ads
           WHERE active = true
           ORDER BY random()
           LIMIT 1`
        );
        if (fallback.rows.length === 0) return res.json({ ad: null });
        const ad = fallback.rows[0];
        pool.query('UPDATE test_arena_ads SET impressions = impressions + 1 WHERE id = $1', [ad.id]).catch(() => {});
        return res.json({ ad: formatAd(ad) });
      }

      const ad = result.rows[0];
      pool.query('UPDATE test_arena_ads SET impressions = impressions + 1 WHERE id = $1', [ad.id]).catch(() => {});
      return res.json({ ad: formatAd(ad) });

    } catch (err) {
      console.error('[ads/serve] error:', err.message);
      return res.status(500).json({ error: 'Server error', detail: err.message });
    }
  }

  // ── GET /api/ads/click?id=123 ───────────────────────────────────────────
  if (action === 'click') {
    const id = parseInt(req.query.id, 10);
    if (!id) return res.status(400).json({ error: 'Missing or invalid id' });
    try {
      const result = await pool.query('SELECT target_url FROM test_arena_ads WHERE id = $1', [id]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'Ad not found' });
      pool.query('UPDATE test_arena_ads SET clicks = clicks + 1 WHERE id = $1', [id]).catch(() => {});
      res.writeHead(302, { Location: result.rows[0].target_url });
      return res.end();
    } catch (err) {
      console.error('[ads/click] error:', err.message);
      return res.status(500).json({ error: 'Server error' });
    }
  }

  return res.status(404).json({ error: 'Unknown action. Use ?action=serve or ?action=click' });
};

function formatAd(ad) {
  return {
    id: ad.id,
    title: ad.title,
    description: ad.description || null,
    imageUrl: ad.image_url || null,
    targetUrl: ad.target_url,
    sponsorName: ad.sponsor_name,
  };
}
