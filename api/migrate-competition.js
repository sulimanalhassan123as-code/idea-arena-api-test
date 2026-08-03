// api/migrate-competition.js — One-time migration to create competition tables
const { getPool } = require('./_lib/db');
const { getAdminUser } = require('./_lib/auth');
const { applyCors } = require('./_lib/cors');

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  
  // Only allow admin to run this
  const admin = getAdminUser(req);
  if (!admin) return res.status(403).json({ error: 'Admin access required' });
  
  const pool = getPool();
  const results = [];
  
  try {
    // Create each table one by one, capturing any errors
    const tables = [
      {
        name: 'arena_competitions',
        sql: `CREATE TABLE IF NOT EXISTS arena_competitions (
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
        )`
      },
      {
        name: 'arena_competition_entries',
        sql: `CREATE TABLE IF NOT EXISTS arena_competition_entries (
          id SERIAL PRIMARY KEY,
          competition_id INTEGER REFERENCES arena_competitions(id) ON DELETE CASCADE,
          user_id INTEGER REFERENCES arena_users(id) ON DELETE CASCADE,
          joined_at TIMESTAMPTZ DEFAULT NOW(),
          snapshot_points INTEGER DEFAULT 0,
          UNIQUE(competition_id, user_id)
        )`
      },
      {
        name: 'arena_competition_scores',
        sql: `CREATE TABLE IF NOT EXISTS arena_competition_scores (
          id SERIAL PRIMARY KEY,
          competition_id INTEGER REFERENCES arena_competitions(id) ON DELETE CASCADE,
          user_id INTEGER REFERENCES arena_users(id) ON DELETE CASCADE,
          event_type TEXT NOT NULL,
          points INTEGER DEFAULT 0,
          description TEXT,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )`
      },
      {
        name: 'arena_competition_winners',
        sql: `CREATE TABLE IF NOT EXISTS arena_competition_winners (
          id SERIAL PRIMARY KEY,
          competition_id INTEGER REFERENCES arena_competitions(id) ON DELETE CASCADE,
          user_id INTEGER REFERENCES arena_users(id) ON DELETE CASCADE,
          rank INTEGER NOT NULL,
          prize_amount NUMERIC(10,2) DEFAULT 0,
          status TEXT DEFAULT 'pending',
          awarded_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ DEFAULT NOW()
        )`
      }
    ];
    
    for (const t of tables) {
      try {
        await pool.query(t.sql);
        results.push({ table: t.name, status: 'OK' });
      } catch (err) {
        results.push({ table: t.name, error: err.message });
      }
    }
    
    // Verify tables exist
    const check = await pool.query(`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'arena_competition%'
    `);
    
    return res.json({ 
      success: true, 
      results,
      existingTables: check.rows.map(r => r.tablename)
    });
  } catch (err) {
    return res.status(500).json({ error: err.message, results });
  }
};
