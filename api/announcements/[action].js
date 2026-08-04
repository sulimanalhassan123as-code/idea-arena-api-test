const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');
const { applyCors } = require('../_lib/cors');

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  const action = req.query.action;
  const method = req.method;

  // GET /api/announcements — public, returns active non-expired announcements
  if (!action || action === 'list') {
    try {
      const pool = getPool();
      const result = await pool.query(`
        SELECT id, title, body, type, pinned, created_at
        FROM test_arena_announcements
        WHERE is_active = true
          AND (expires_at IS NULL OR expires_at > NOW())
        ORDER BY pinned DESC, created_at DESC
        LIMIT 10
      `);
      return res.json({ announcements: result.rows });
    } catch (err) {
      console.error('[announcements] list error:', err.message);
      return res.json({ announcements: [] });
    }
  }

  // All other actions require admin auth
  const admin = getAuthUser(req);
  if (!admin || admin.role !== 'admin') {
    return res.status(403).json({ error: 'Admin access required' });
  }

  // GET /api/announcements/all — admin only, all including inactive
  if (action === 'all') {
    try {
      const pool = getPool();
      const result = await pool.query(
        'SELECT * FROM test_arena_announcements ORDER BY created_at DESC LIMIT 50'
      );
      return res.json({ announcements: result.rows });
    } catch (err) {
      console.error('[announcements] all error:', err.message);
      return res.status(500).json({ error: 'Server error' });
    }
  }

  // POST /api/announcements/create — admin only
  if (action === 'create' && method === 'POST') {
    try {
      const { title, body, type = 'info', pinned = false, expires_at } = req.body;
      if (!title || !body) return res.status(400).json({ error: 'Title and body required' });
      const pool = getPool();
      const result = await pool.query(
        `INSERT INTO test_arena_announcements (title, body, type, pinned, expires_at)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [String(title).slice(0, 100), String(body).slice(0, 600), type, pinned, expires_at || null]
      );
      return res.json({ announcement: result.rows[0] });
    } catch (err) {
      console.error('[announcements] create error:', err.message);
      return res.status(500).json({ error: 'Server error' });
    }
  }

  // POST /api/announcements/toggle — admin only, activate/deactivate
  if (action === 'toggle' && method === 'POST') {
    try {
      const { id } = req.body;
      if (!id) return res.status(400).json({ error: 'ID required' });
      const pool = getPool();
      const result = await pool.query(
        'UPDATE test_arena_announcements SET is_active = NOT is_active WHERE id = $1 RETURNING is_active',
        [id]
      );
      if (result.rows.length === 0) return res.status(404).json({ error: 'Announcement not found' });
      return res.json({ is_active: result.rows[0].is_active });
    } catch (err) {
      console.error('[announcements] toggle error:', err.message);
      return res.status(500).json({ error: 'Server error' });
    }
  }

  // POST /api/announcements/delete — admin only
  if (action === 'delete' && method === 'POST') {
    try {
      const { id } = req.body;
      if (!id) return res.status(400).json({ error: 'ID required' });
      const pool = getPool();
      await pool.query('DELETE FROM test_arena_announcements WHERE id = $1', [id]);
      return res.json({ ok: true });
    } catch (err) {
      console.error('[announcements] delete error:', err.message);
      return res.status(500).json({ error: 'Server error' });
    }
  }

  return res.status(404).json({ error: 'Unknown announcements action' });
};
