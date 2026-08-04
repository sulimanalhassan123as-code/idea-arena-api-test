// api/competition/[action].js — Ranking Competition System
const { getPool } = require('../_lib/db');
const { ensureSchema } = require('../_lib/migrate');
const { getAuthUser, getAdminUser } = require('../_lib/auth');
const { applyCors } = require('../_lib/cors');

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  // Ensure competition tables exist with UUID user_id (run once per cold start)
  if (!global._competitionTablesReady) {
    global._competitionTablesReady = true;
    const _pool = getPool();
    try {
      // Check if tables exist with wrong column type (INTEGER user_id)
      const check = await _pool.query(`SELECT column_name, data_type FROM information_schema.columns WHERE table_name = 'test_arena_competition_entries' AND column_name = 'user_id'`);
      if (check.rows.length > 0 && check.rows[0].data_type !== 'uuid') {
        // Old tables with INTEGER user_id exist — drop and recreate with UUID
        await _pool.query(`DROP TABLE IF EXISTS test_arena_competition_winners CASCADE; DROP TABLE IF EXISTS test_arena_competition_scores CASCADE; DROP TABLE IF EXISTS test_arena_competition_entries CASCADE; DROP TABLE IF EXISTS test_arena_competitions CASCADE;`);
      }
      await _pool.query(`CREATE TABLE IF NOT EXISTS test_arena_competitions (id SERIAL PRIMARY KEY, name TEXT NOT NULL, description TEXT, type TEXT DEFAULT 'points', start_date TIMESTAMPTZ NOT NULL, end_date TIMESTAMPTZ NOT NULL, status TEXT DEFAULT 'upcoming', prize_pool NUMERIC(10,2) DEFAULT 0, prize_structure JSONB DEFAULT '[]', banner_color TEXT DEFAULT '#fdd835', is_active BOOLEAN DEFAULT TRUE, created_by TEXT, created_at TIMESTAMPTZ DEFAULT NOW()); CREATE TABLE IF NOT EXISTS test_arena_competition_entries (id SERIAL PRIMARY KEY, competition_id INTEGER, user_id UUID, joined_at TIMESTAMPTZ DEFAULT NOW(), snapshot_points INTEGER DEFAULT 0, UNIQUE(competition_id, user_id)); CREATE TABLE IF NOT EXISTS test_arena_competition_scores (id SERIAL PRIMARY KEY, competition_id INTEGER, user_id UUID, event_type TEXT NOT NULL, points INTEGER DEFAULT 0, description TEXT, created_at TIMESTAMPTZ DEFAULT NOW()); CREATE TABLE IF NOT EXISTS test_arena_competition_winners (id SERIAL PRIMARY KEY, competition_id INTEGER, user_id UUID, rank INTEGER NOT NULL, prize_amount NUMERIC(10,2) DEFAULT 0, status TEXT DEFAULT 'pending', awarded_at TIMESTAMPTZ, created_at TIMESTAMPTZ DEFAULT NOW())`);
    } catch (e) { console.error('[competition table init]', e.message); }
  }
  const { action } = req.query;

  // ===== PUBLIC: Get active competitions =====
  if (action === 'list') {
    try {
      const pool = getPool();
      const now = new Date();
      const result = await pool.query(`
        SELECT * FROM test_arena_competitions 
        WHERE is_active = TRUE 
        ORDER BY created_at DESC
      `);
      
      const competitions = result.rows.map(c => ({
        id: c.id,
        name: c.name,
        description: c.description,
        type: c.type,
        startDate: c.start_date,
        endDate: c.end_date,
        status: new Date(c.start_date) > now ? 'upcoming' : new Date(c.end_date) < now ? 'ended' : 'active',
        prizePool: parseFloat(c.prize_pool),
        prizeStructure: c.prize_structure || [],
        bannerColor: c.banner_color,
      }));
      
      return res.json({ competitions });
    } catch (err) {
      console.error('[competition/list] error:', err.message);
      return res.status(500).json({ error: err.message, detail: err.stack ? err.stack.split('\n').slice(0,3).join(' ') : '' });
    }
  }

  // ===== USER: Get competition leaderboard =====
  if (action === 'leaderboard') {
    const user = getAuthUser(req);
    try {
      const pool = getPool();
      const competitionId = req.query.competitionId;
      if (!competitionId) return res.status(400).json({ error: 'Competition ID required' });

      const compResult = await pool.query('SELECT * FROM test_arena_competitions WHERE id = $1 AND is_active = TRUE', [competitionId]);
      if (compResult.rows.length === 0) return res.status(404).json({ error: 'Competition not found' });
      const comp = compResult.rows[0];

      const now = new Date();
      const status = new Date(comp.start_date) > now ? 'upcoming' : new Date(comp.end_date) < now ? 'ended' : 'active';

      const leaderboardResult = await pool.query(`
        SELECT 
          cs.user_id,
          u.name,
          u.rank as user_rank,
          u.is_premium,
          SUM(cs.points) as competition_points,
          COUNT(cs.id) as event_count,
          RANK() OVER (ORDER BY SUM(cs.points) DESC) as competition_rank
        FROM test_arena_competition_scores cs
        JOIN test_arena_users u ON u.id = cs.user_id
        WHERE cs.competition_id = $1
        GROUP BY cs.user_id, u.name, u.rank, u.is_premium
        ORDER BY competition_points DESC
        LIMIT 100
      `, [competitionId]);

      const totalResult = await pool.query('SELECT COUNT(DISTINCT user_id) as total FROM test_arena_competition_scores WHERE competition_id = $1', [competitionId]);
      const totalParticipants = parseInt(totalResult.rows[0].total);

      let myEntry = null;
      if (user) {
        const myResult = await pool.query(`
          SELECT 
            cs.user_id,
            u.name,
            SUM(cs.points) as competition_points,
            RANK() OVER (ORDER BY SUM(cs.points) DESC) as competition_rank
          FROM test_arena_competition_scores cs
          JOIN test_arena_users u ON u.id = cs.user_id
          WHERE cs.competition_id = $1
          GROUP BY cs.user_id, u.name
          HAVING cs.user_id = $2
        `, [competitionId, user.id]);
        if (myResult.rows.length > 0) {
          myEntry = {
            rank: parseInt(myResult.rows[0].competition_rank),
            points: parseInt(myResult.rows[0].competition_points),
          };
        }
      }

      const timeRemaining = Math.max(0, new Date(comp.end_date).getTime() - now.getTime());
      const daysLeft = Math.floor(timeRemaining / (1000 * 60 * 60 * 24));
      const hoursLeft = Math.floor((timeRemaining % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));

      return res.json({
        competition: {
          id: comp.id,
          name: comp.name,
          description: comp.description,
          type: comp.type,
          startDate: comp.start_date,
          endDate: comp.end_date,
          status,
          prizePool: parseFloat(comp.prize_pool),
          prizeStructure: comp.prize_structure || [],
          bannerColor: comp.banner_color,
        },
        leaderboard: leaderboardResult.rows.map((r, i) => ({
          rank: parseInt(r.competition_rank) || (i + 1),
          name: r.name,
          userRank: r.user_rank,
          isPremium: r.is_premium,
          points: parseInt(r.competition_points),
          events: parseInt(r.event_count),
        })),
        totalParticipants,
        myEntry,
        timeRemaining: { days: daysLeft, hours: hoursLeft, total: timeRemaining },
      });
    } catch (err) {
      console.error('[competition/leaderboard] error:', err.message);
      return res.status(500).json({ error: err.message, detail: err.stack ? err.stack.split('\n').slice(0,3).join(' ') : '' });
    }
  }

  // ===== USER: Join a competition =====
  if (action === 'join' && req.method === 'POST') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const pool = getPool();
      const { competitionId } = req.body;
      if (!competitionId) return res.status(400).json({ error: 'Competition ID required' });

      const comp = await pool.query('SELECT * FROM test_arena_competitions WHERE id = $1 AND is_active = TRUE', [competitionId]);
      if (comp.rows.length === 0) return res.status(404).json({ error: 'Competition not found' });

      await pool.query(`
        INSERT INTO test_arena_competition_entries (competition_id, user_id, snapshot_points)
        VALUES ($1, $2, $3)
        ON CONFLICT (competition_id, user_id) DO NOTHING
      `, [competitionId, user.id, user.points || 0]);

      return res.json({ success: true, message: 'Joined competition!' });
    } catch (err) {
      console.error('[competition/join] error:', err.message);
      return res.status(500).json({ error: err.message, detail: err.stack ? err.stack.split('\n').slice(0,3).join(' ') : '' });
    }
  }

  // ===== USER: Get my competition stats =====
  if (action === 'my-stats') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const pool = getPool();
      const result = await pool.query(`
        SELECT 
          c.id, c.name, c.start_date, c.end_date, c.prize_pool,
          (SELECT COALESCE(SUM(points),0) FROM test_arena_competition_scores WHERE competition_id = c.id AND user_id = $1) as my_points,
          (SELECT COUNT(*) FROM test_arena_competition_scores WHERE competition_id = c.id AND user_id = $1) as my_events,
          (SELECT COUNT(DISTINCT user_id) FROM test_arena_competition_scores WHERE competition_id = c.id) as total_participants
        FROM test_arena_competitions c
        WHERE c.is_active = TRUE
        ORDER BY c.created_at DESC
      `, [user.id]);

      return res.json({ competitions: result.rows.map(r => ({
        id: r.id,
        name: r.name,
        startDate: r.start_date,
        endDate: r.end_date,
        prizePool: parseFloat(r.prize_pool),
        myPoints: parseInt(r.my_points) || 0,
        myEvents: parseInt(r.my_events) || 0,
        totalParticipants: parseInt(r.total_participants) || 0,
      })) });
    } catch (err) {
      console.error('[competition/my-stats] error:', err.message);
      return res.status(500).json({ error: err.message, detail: err.stack ? err.stack.split('\n').slice(0,3).join(' ') : '' });
    }
  }

  // ===== ADMIN: Create competition =====
  if (action === 'admin-create' && req.method === 'POST') {
    const admin = getAdminUser(req);
    if (!admin) return res.status(403).json({ error: 'Admin access required' });
    try {
      const pool = getPool();
      const { name, description, type, startDate, endDate, prizePool, prizeStructure, bannerColor } = req.body;
      
      if (!name || !startDate || !endDate) return res.status(400).json({ error: 'Name, start date, and end date are required' });

      const result = await pool.query(`
        INSERT INTO test_arena_competitions (name, description, type, start_date, end_date, prize_pool, prize_structure, banner_color, created_by)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING id, name, start_date, end_date, prize_pool
      `, [
        name,
        description || '',
        type || 'points',
        startDate,
        endDate,
        parseFloat(prizePool) || 0,
        JSON.stringify(prizeStructure || [
          { rank: 1, prize: 'GH₵50 + Diamond Badge', badge: '👑' },
          { rank: 2, prize: 'GH₵30 + Gold Badge', badge: '🥇' },
          { rank: 3, prize: 'GH₵15 + Silver Badge', badge: '🥈' },
          { rank: '4-10', prize: 'GH₵5 each', badge: '🏅' },
          { rank: '11-50', prize: '100 bonus points', badge: '⭐' },
        ]),
        bannerColor || '#fdd835',
        admin.username,
      ]);

      // Auto-join all active users
      await pool.query(`
        INSERT INTO test_arena_competition_entries (competition_id, user_id, snapshot_points)
        SELECT $1, id, points FROM test_arena_users WHERE status = 'active'
        ON CONFLICT DO NOTHING
      `, [result.rows[0].id]).catch(() => {});  // non-fatal if auto-join fails

      return res.json({ 
        success: true, 
        competition: {
          id: result.rows[0].id,
          name: result.rows[0].name,
          startDate: result.rows[0].start_date,
          endDate: result.rows[0].end_date,
          prizePool: parseFloat(result.rows[0].prize_pool),
        }
      });
    } catch (err) {
      console.error('[competition/admin-create] error:', err.message);
      return res.status(500).json({ error: err.message, detail: err.stack ? err.stack.split('\n').slice(0,3).join(' ') : '' });
    }
  }

  // ===== ADMIN: List all competitions =====
  if (action === 'admin-list') {
    const admin = getAdminUser(req);
    if (!admin) return res.status(403).json({ error: 'Admin access required' });
    try {
      const pool = getPool();
      const result = await pool.query(`
        SELECT c.*, 
          (SELECT COUNT(DISTINCT user_id) FROM test_arena_competition_scores WHERE competition_id = c.id) as participant_count
        FROM test_arena_competitions c
        ORDER BY c.created_at DESC
      `);
      return res.json({ competitions: result.rows.map(c => ({
        id: c.id,
        name: c.name,
        description: c.description,
        type: c.type,
        startDate: c.start_date,
        endDate: c.end_date,
        isActive: c.is_active,
        prizePool: parseFloat(c.prize_pool),
        prizeStructure: c.prize_structure || [],
        bannerColor: c.banner_color,
        participants: parseInt(c.participant_count) || 0,
      })) });
    } catch (err) {
      console.error('[competition/admin-list] error:', err.message);
      return res.status(500).json({ error: err.message, detail: err.stack ? err.stack.split('\n').slice(0,3).join(' ') : '' });
    }
  }

  // ===== ADMIN: End/Close a competition (optionally auto-reward) =====
  if (action === 'admin-end' && req.method === 'POST') {
    const admin = getAdminUser(req);
    if (!admin) return res.status(403).json({ error: 'Admin access required' });
    try {
      const pool = getPool();
      const { competitionId, autoReward } = req.body;
      if (!competitionId) return res.status(400).json({ error: 'Competition ID required' });

      await pool.query('UPDATE test_arena_competitions SET is_active = FALSE, status = $1 WHERE id = $2', ['ended', competitionId]);

      if (autoReward) {
        const winnersResult = await pool.query(`
          SELECT user_id, SUM(points) as total_points,
            RANK() OVER (ORDER BY SUM(points) DESC) as comp_rank
          FROM test_arena_competition_scores
          WHERE competition_id = $1
          GROUP BY user_id
          ORDER BY total_points DESC
          LIMIT 50
        `, [competitionId]);

        const comp = await pool.query('SELECT prize_structure, prize_pool FROM test_arena_competitions WHERE id = $1', [competitionId]);
        const prizeStructure = comp.rows[0]?.prize_structure || [];
        const winnersList = [];

        for (const w of winnersResult.rows) {
          let prize = 0;
          let prizeDesc = '';
          for (const tier of prizeStructure) {
            if (typeof tier.rank === 'number' && parseInt(w.comp_rank) === tier.rank) {
              prize = parseFloat(String(tier.prize).replace(/[^0-9.]/g, '')) || 0;
              prizeDesc = tier.prize;
              break;
            }
          }
          if (prize > 0) {
            await pool.query('UPDATE test_arena_users SET cash_balance = cash_balance + $1, lifetime_earned = lifetime_earned + $1 WHERE id = $2', [prize, w.user_id]);
            await pool.query('INSERT INTO test_arena_transactions (user_id, type, description, amount, points, status) VALUES ($1, $2, $3, $4, 0, $5)', [w.user_id, 'competition_prize', 'Competition prize (Rank ' + w.comp_rank + ')', prize, 'paid']);
          }
          await pool.query('INSERT INTO test_arena_competition_winners (competition_id, user_id, rank, prize_amount, status, awarded_at) VALUES ($1, $2, $3, $4, $5, NOW()) ON CONFLICT DO NOTHING', [competitionId, w.user_id, parseInt(w.comp_rank), prize, prize > 0 ? 'awarded' : 'recorded']);
          if (parseInt(w.comp_rank) <= 10) winnersList.push({ rank: parseInt(w.comp_rank), userId: w.user_id, prize });
        }

        return res.json({ success: true, message: 'Competition ended and prizes awarded!', winners: winnersList });
      }

      return res.json({ success: true, message: 'Competition ended' });
    } catch (err) {
      console.error('[competition/admin-end] error:', err.message);
      return res.status(500).json({ error: err.message, detail: err.stack ? err.stack.split('\n').slice(0,3).join(' ') : '' });
    }
  }

  // ===== ADMIN: Delete competition =====
  if (action === 'admin-delete' && req.method === 'POST') {
    const admin = getAdminUser(req);
    if (!admin) return res.status(403).json({ error: 'Admin access required' });
    try {
      const pool = getPool();
      const { competitionId } = req.body;
      await pool.query('DELETE FROM test_arena_competitions WHERE id = $1', [competitionId]);
      return res.json({ success: true, message: 'Competition deleted' });
    } catch (err) {
      console.error('[competition/admin-delete] error:', err.message);
      return res.status(500).json({ error: err.message, detail: err.stack ? err.stack.split('\n').slice(0,3).join(' ') : '' });
    }
  }

  res.status(404).json({ error: 'Unknown competition endpoint' });
};
