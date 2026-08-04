// api/vault/[action].js — Idea Vault: owner-only production pipeline
const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');
const { applyCors } = require('../_lib/cors');

const VAULT_STATUSES = ['raw', 'reviewing', 'production', 'launched', 'archived'];

// Use the same JWT-based admin check as all other admin endpoints
function isAdmin(req) {
  const user = getAuthUser(req);
  return user && user.role === 'admin';
}

async function ensureVaultTable(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS idea_vault (
      id                 SERIAL PRIMARY KEY,
      idea_id            INT,
      user_id            INT,
      title              TEXT,
      problem            TEXT,
      solution           TEXT,
      revenue            TEXT,
      cost               TEXT,
      category           TEXT,
      ai_score           NUMERIC DEFAULT 0,
      vault_status       TEXT DEFAULT 'raw',
      owner_notes        TEXT DEFAULT '',
      submitter_name     TEXT,
      submitter_whatsapp TEXT,
      added_at           TIMESTAMPTZ DEFAULT NOW(),
      updated_at         TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_vault_status ON idea_vault(vault_status);
    CREATE INDEX IF NOT EXISTS idx_vault_idea   ON idea_vault(idea_id);
  `);
}

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;

  // Gate ALL actions — check admin JWT first
  if (!isAdmin(req)) return res.status(403).json({ error: 'Admin access required' });

  const action = req.query.action;
  const pool = getPool();

  // Ensure table exists (safe — idempotent)
  try { await ensureVaultTable(pool); } catch (_) {}

  // ─── LIST ─────────────────────────────────────────────────────────────────
  if (action === 'list' && req.method === 'GET') {
    const status = req.query.status || null;
    try {
      const result = status
        ? await pool.query('SELECT * FROM idea_vault WHERE vault_status = $1 ORDER BY added_at DESC', [status])
        : await pool.query('SELECT * FROM idea_vault ORDER BY added_at DESC');
      return res.json(result.rows);
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  // ─── ADD ──────────────────────────────────────────────────────────────────
  if (action === 'add' && req.method === 'POST') {
    const { idea_id, notes } = req.body;
    if (!idea_id) return res.status(400).json({ error: 'idea_id required' });
    try {
      const ideaRes = await pool.query(
        `SELECT i.*, u.name AS submitter_name, u.whatsapp AS submitter_whatsapp
         FROM test_arena_ideas i LEFT JOIN test_arena_users u ON u.id = i.user_id
         WHERE i.id = $1`, [idea_id]);
      if (ideaRes.rows.length === 0) return res.status(404).json({ error: 'Idea not found' });
      const idea = ideaRes.rows[0];

      const dup = await pool.query('SELECT id FROM idea_vault WHERE idea_id = $1', [idea_id]);
      if (dup.rows.length > 0) return res.status(409).json({ error: 'Already in vault' });

      const result = await pool.query(`
        INSERT INTO idea_vault (idea_id, user_id, title, problem, solution, revenue, cost, category, ai_score, vault_status, owner_notes, submitter_name, submitter_whatsapp)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'raw',$10,$11,$12) RETURNING *`,
        [idea.id, idea.user_id, idea.problem?.slice(0,80)||'Untitled', idea.problem, idea.solution,
         idea.revenue, idea.cost, idea.category, idea.ai_score||0, notes||'',
         idea.submitter_name, idea.submitter_whatsapp]);
      return res.status(201).json(result.rows[0]);
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  // ─── UPDATE ───────────────────────────────────────────────────────────────
  if (action === 'update' && req.method === 'POST') {
    const { id, vault_status, owner_notes } = req.body;
    if (!id) return res.status(400).json({ error: 'id required' });
    if (vault_status && !VAULT_STATUSES.includes(vault_status))
      return res.status(400).json({ error: `Status must be: ${VAULT_STATUSES.join(', ')}` });
    try {
      const result = await pool.query(
        `UPDATE idea_vault SET
           vault_status = COALESCE($1, vault_status),
           owner_notes  = COALESCE($2, owner_notes),
           updated_at   = NOW()
         WHERE id = $3 RETURNING *`,
        [vault_status||null, owner_notes !== undefined ? owner_notes : null, id]);
      if (result.rows.length === 0) return res.status(404).json({ error: 'Not found' });
      return res.json(result.rows[0]);
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  // ─── DELETE ───────────────────────────────────────────────────────────────
  if (action === 'delete' && req.method === 'POST') {
    const { id } = req.body;
    if (!id) return res.status(400).json({ error: 'id required' });
    try {
      await pool.query('DELETE FROM idea_vault WHERE id = $1', [id]);
      return res.json({ success: true });
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  // ─── STATS ────────────────────────────────────────────────────────────────
  if (action === 'stats' && req.method === 'GET') {
    try {
      const result = await pool.query('SELECT vault_status, COUNT(*) as count FROM idea_vault GROUP BY vault_status');
      const stats = {};
      for (const s of VAULT_STATUSES) stats[s] = 0;
      for (const row of result.rows) stats[row.vault_status] = parseInt(row.count);
      return res.json(stats);
    } catch (err) { return res.status(500).json({ error: err.message }); }
  }

  res.status(404).json({ error: 'Unknown vault action' });
};
