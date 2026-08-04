const express = require('express');
const router = express.Router();
const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

// GET /api/announcements — public, returns active non-expired announcements
router.get('/', async (req, res) => {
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
    res.json({ announcements: result.rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/announcements/create — admin only
router.post('/create', async (req, res) => {
  const adminKey = req.headers['x-admin-key'];
  if (adminKey !== process.env.ADMIN_KEY) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const { title, body, type = 'info', pinned = false, expires_at } = req.body;
    if (!title || !body) return res.status(400).json({ error: 'Title and body required' });
    const pool = getPool();
    const result = await pool.query(
      `INSERT INTO test_arena_announcements (title, body, type, pinned, expires_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING *`,
      [title.slice(0, 100), body.slice(0, 600), type, pinned, expires_at || null]
    );
    res.json({ announcement: result.rows[0] });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Server error' });
  }
});

// GET /api/announcements/all — admin only, all including inactive
router.get('/all', async (req, res) => {
  const adminKey = req.headers['x-admin-key'];
  if (adminKey !== process.env.ADMIN_KEY) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const pool = getPool();
    const result = await pool.query(
      `SELECT * FROM test_arena_announcements ORDER BY created_at DESC LIMIT 50`
    );
    res.json({ announcements: result.rows });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/announcements/toggle — admin only, activate/deactivate
router.post('/toggle', async (req, res) => {
  const adminKey = req.headers['x-admin-key'];
  if (adminKey !== process.env.ADMIN_KEY) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const { id } = req.body;
    const pool = getPool();
    const result = await pool.query(
      `UPDATE test_arena_announcements SET is_active = NOT is_active WHERE id = $1 RETURNING is_active`,
      [id]
    );
    res.json({ is_active: result.rows[0]?.is_active });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

// POST /api/announcements/delete — admin only
router.post('/delete', async (req, res) => {
  const adminKey = req.headers['x-admin-key'];
  if (adminKey !== process.env.ADMIN_KEY) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const { id } = req.body;
    const pool = getPool();
    await pool.query('DELETE FROM test_arena_announcements WHERE id = $1', [id]);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: 'Server error' });
  }
});

module.exports = router;
