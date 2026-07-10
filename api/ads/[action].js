const { getPool } = require('../_lib/db');
const { applyCors } = require('../_lib/cors');
const { ensureAdsTable } = require('../_lib/ads');

// Public ad-serving endpoint — no auth required.
// GET  /api/ads/serve?placement=dashboard|leaderboard|landing|login|signup
//      -> { ad: { id, title, description, imageUrl, sponsorName, targetUrl } | null }
// GET  /api/ads/click?id=123   -> 302 redirect to target_url (tracks click)

// Placement groups: landing/login/signup all map to "public" group
const PLACEMENT_GROUPS = {
  landing: ['landing', 'login', 'signup', 'public'],
  login:   ['landing', 'login', 'signup', 'public'],
  signup:  ['landing', 'login', 'signup', 'public'],
  public:  ['landing', 'login', 'signup', 'public'],
  dashboard: ['dashboard'],
  leaderboard: ['leaderboard'],
};

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  const action = req.query.action;
  const pool = getPool();

  try {
    await ensureAdsTable(pool);
  } catch (err) {
    return res.status(500).json({ error: 'Server error' });
  }

  if (action === 'serve') {
    const rawPlacement = (req.query.placement || 'dashboard').toString().toLowerCase();
    // Match exact placement OR 'all' (show everywhere)
    const group = PLACEMENT_GROUPS[rawPlacement] || [rawPlacement];
    const placeholders = group.map((_, i) => `$${i + 1}`).join(', ');
    try {
      const result = await pool.query(
        `SELECT * FROM arena_ads
         WHERE active = true
           AND (placement = ANY($${group.length + 1}::text[]) OR placement = 'all')
         ORDER BY random() LIMIT 1`,
        [...group, group]
      );
      if (result.rows.length === 0) return res.json({ ad: null });
      const ad = result.rows[0];
      pool.query('UPDATE arena_ads SET impressions = impressions + 1 WHERE id = $1', [ad.id]).catch(() => {});
      return res.json({
        ad: {
          id: ad.id,
          title: ad.title,
          description: ad.description || null,
          imageUrl: ad.image_url || null,
          targetUrl: ad.target_url,
          sponsorName: ad.sponsor_name,
        },
      });
    } catch (err) {
      console.error('serve error', err);
      return res.status(500).json({ error: 'Server error' });
    }
  }

  if (action === 'click') {
    const id = req.query.id;
    if (!id) return res.status(400).json({ error: 'Missing id' });
    try {
      const result = await pool.query('SELECT target_url FROM arena_ads WHERE id = $1', [id]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'Ad not found' });
      pool.query('UPDATE arena_ads SET clicks = clicks + 1 WHERE id = $1', [id]).catch(() => {});
      res.writeHead(302, { Location: result.rows[0].target_url });
      return res.end();
    } catch (err) {
      return res.status(500).json({ error: 'Server error' });
    }
  }

  return res.status(404).json({ error: 'Unknown action' });
};
