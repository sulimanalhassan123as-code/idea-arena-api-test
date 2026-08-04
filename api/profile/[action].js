const { getPool } = require('../_lib/db');
const { getAuthUser, hashPassword, comparePassword } = require('../_lib/auth');
const { applyCors } = require('../_lib/cors');
const { sanitizeInput } = require('../_lib/security');

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  const action = req.query.action;

  if (action === 'update' && req.method === 'POST') {
    const authUser = getAuthUser(req);
    if (!authUser) return res.status(401).json({ error: 'Not authenticated' });

    const { name, whatsapp, momo, oldPassword, newPassword } = req.body || {};
    if (!name && !whatsapp && !momo && !newPassword) {
      return res.status(400).json({ error: 'No changes provided' });
    }

    // Validate fields
    if (whatsapp && !/^\d{10,13}$/.test(whatsapp)) return res.status(400).json({ error: 'WhatsApp must be 10-13 digits' });
    if (momo && !/^\d{10,13}$/.test(momo)) return res.status(400).json({ error: 'MoMo must be 10-13 digits' });
    if (newPassword && newPassword.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    if (name && name.length > 50) return res.status(400).json({ error: 'Name too long' });

    try {
      const pool = getPool();
      const existing = await pool.query('SELECT id, password_hash, whatsapp, momo FROM test_arena_users WHERE id = $1', [authUser.id]);
      if (!existing.rows.length) return res.status(404).json({ error: 'User not found' });
      const user = existing.rows[0];

      // Password change — verify old password first
      let newHash = null;
      if (newPassword) {
        if (!oldPassword) return res.status(400).json({ error: 'Current password required' });
        if (!comparePassword(oldPassword, user.password_hash)) return res.status(401).json({ error: 'Wrong current password' });
        newHash = hashPassword(newPassword);
      }

      // Check phone uniqueness if changed
      if (whatsapp && whatsapp !== user.whatsapp) {
        const dup = await pool.query('SELECT id FROM test_arena_users WHERE (whatsapp = $1 OR momo = $1) AND id != $2', [whatsapp, authUser.id]);
        if (dup.rows.length) return res.status(409).json({ error: 'That WhatsApp number is already registered' });
      }
      if (momo && momo !== user.momo) {
        const dup = await pool.query('SELECT id FROM test_arena_users WHERE (whatsapp = $1 OR momo = $1) AND id != $2', [momo, authUser.id]);
        if (dup.rows.length) return res.status(409).json({ error: 'That MoMo number is already registered' });
      }

      // Build update query
      const sets = [];
      const vals = [];
      let idx = 1;
      if (name) { sets.push(`name = $${idx++}`); vals.push(sanitizeInput(name, 50)); }
      if (whatsapp) { sets.push(`whatsapp = $${idx++}`); vals.push(whatsapp); }
      if (momo) { sets.push(`momo = $${idx++}`); vals.push(momo); }
      if (newHash) { sets.push(`password_hash = $${idx++}`); vals.push(newHash); }
      sets.push(`updated_at = NOW()`);
      vals.push(authUser.id);

      const updated = await pool.query(
        `UPDATE test_arena_users SET ${sets.join(', ')} WHERE id = $${idx} RETURNING id, name, whatsapp, momo, rank, xp, points, cash_balance, status`,
        vals
      );
      const u = updated.rows[0];

      // Telegram notify
      try {
        const botToken = process.env.TELEGRAM_BOT_TOKEN;
        const chatId = process.env.TELEGRAM_CHAT_ID;
        if (botToken && chatId) {
          const safeName = (u.name || 'Unknown').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
          const changes = [name && 'name', whatsapp && 'WhatsApp', momo && 'MoMo', newPassword && 'password'].filter(Boolean).join(', ');
          await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ chat_id: chatId, parse_mode: 'HTML',
              text: `✏️ <b>Profile Updated</b>\n\n👤 ${safeName}\n📝 Changed: ${changes}`
            })
          });
        }
      } catch (_) {}

      return res.json({
        ok: true,
        user: { id: u.id, name: u.name, whatsapp: u.whatsapp, momo: u.momo, rank: u.rank, xp: u.xp, points: u.points, cashBalance: parseFloat(u.cash_balance), status: u.status }
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  }

  res.status(404).json({ error: 'Unknown profile endpoint' });
};
