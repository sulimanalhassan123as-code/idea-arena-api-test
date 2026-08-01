const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');
const { applyCors } = require('../_lib/cors');
const { ensureSchema } = require('../_lib/migrate');

const OWNER_WHATSAPP = '0599931348';

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  await ensureSchema(getPool());
  const action = req.query.action;

  // GET /api/chat/messages — get recent chat messages
  if (action === 'messages' && req.method === 'GET') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const pool = getPool();
      const limit = Math.min(parseInt(req.query.limit) || 50, 100);
      const before = req.query.before;
      
      let query = `SELECT id, user_id, user_name, user_rank, is_premium, is_owner, message, created_at
                   FROM arena_chat_messages`;
      let params = [];
      if (before) {
        query += ` WHERE id < $1`;
        params.push(parseInt(before));
      }
      query += ` ORDER BY id DESC LIMIT $${params.length + 1}`;
      params.push(limit);

      const result = await pool.query(query, params);
      return res.json({ messages: result.rows.reverse() }); // oldest first
    } catch (err) {
      console.error('[chat messages]', err.message);
      return res.status(500).json({ error: 'Server error' });
    }
  }

  // POST /api/chat/send — send a chat message
  if (action === 'send' && req.method === 'POST') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const { message } = req.body || {};
      if (!message || typeof message !== 'string') return res.status(400).json({ error: 'Message required' });
      if (message.length > 500) return res.status(400).json({ error: 'Message too long (max 500 chars)' });
      
      // Basic profanity/abuse filter
      const blocked = ['spam', 'scam', 'fuck', 'shit'];
      const lower = message.toLowerCase();
      for (const w of blocked) {
        if (lower.includes(w)) return res.status(400).json({ error: 'Message contains blocked content' });
      }

      const pool = getPool();
      const u = await pool.query('SELECT name, whatsapp, rank, is_premium FROM arena_users WHERE id = $1', [user.id]);
      if (u.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      
      const ud = u.rows[0];
      const isOwner = ud.whatsapp === OWNER_WHATSAPP;
      
      // Rate limit: max 5 messages per 30 seconds
      const recent = await pool.query(
        `SELECT COUNT(*) FROM arena_chat_messages WHERE user_id = $1 AND created_at >= NOW() - INTERVAL '30 seconds'`,
        [user.id]
      );
      if (parseInt(recent.rows[0].count) >= 5) {
        return res.status(429).json({ error: 'Slow down! Wait a few seconds.' });
      }

      const result = await pool.query(
        `INSERT INTO arena_chat_messages (user_id, user_name, user_rank, is_premium, is_owner, message)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, created_at`,
        [user.id, ud.name, ud.rank || 'Bronze', ud.is_premium || false, isOwner, message.trim()]
      );

      return res.json({
        success: true,
        message: {
          id: result.rows[0].id,
          user_id: user.id,
          user_name: ud.name,
          user_rank: ud.rank || 'Bronze',
          is_premium: ud.is_premium || false,
          is_owner: isOwner,
          message: message.trim(),
          created_at: result.rows[0].created_at,
        }
      });
    } catch (err) {
      console.error('[chat send]', err.message);
      return res.status(500).json({ error: 'Server error' });
    }
  }

  // GET /api/chat/who — get online users (active in last 5 min)
  if (action === 'who' && req.method === 'GET') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const pool = getPool();
      const result = await pool.query(
        `SELECT DISTINCT user_name, user_rank, is_premium, is_owner, MAX(created_at) as last_active
         FROM arena_chat_messages 
         WHERE created_at >= NOW() - INTERVAL '5 minutes'
         GROUP BY user_name, user_rank, is_premium, is_owner
         ORDER BY last_active DESC LIMIT 30`
      );
      return res.json({ users: result.rows });
    } catch (err) {
      return res.status(500).json({ error: 'Server error' });
    }
  }

  return res.status(404).json({ error: 'Unknown chat action' });
};
