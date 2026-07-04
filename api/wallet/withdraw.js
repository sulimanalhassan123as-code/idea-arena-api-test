const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  
  const authUser = getAuthUser(req);
  if (!authUser) return res.status(401).json({ error: 'Not authenticated' });
  
  try {
    const pool = getPool();
    const userResult = await pool.query('SELECT cash_balance, momo, whatsapp, name FROM arena_users WHERE id = $1', [authUser.id]);
    if (userResult.rows.length === 0) return res.status(404).json({ error: 'User not found' });
    
    const user = userResult.rows[0];
    const balance = parseFloat(user.cash_balance);
    
    if (balance < 20) return res.status(400).json({ error: `Minimum withdrawal is GH₵20. Your balance: GH₵${balance.toFixed(2)}` });
    
    const existing = await pool.query('SELECT id FROM arena_payouts WHERE user_id = $1 AND status = $2', [authUser.id, 'pending']);
    if (existing.rows.length > 0) return res.status(400).json({ error: 'You already have a pending withdrawal' });
    
    const momoStr = user.momo.replace(/\s/g, '');
    let network = 'MTN';
    if (momoStr.startsWith('024') || momoStr.startsWith('054') || momoStr.startsWith('055')) network = 'MTN';
    else if (momoStr.startsWith('020') || momoStr.startsWith('050')) network = 'MTN';
    else if (momoStr.startsWith('026') || momoStr.startsWith('056') || momoStr.startsWith('027') || momoStr.startsWith('057')) network = 'AirtelTigo';
    else if (momoStr.startsWith('025') || momoStr.startsWith('059')) network = 'Telecel';
    
    const payout = await pool.query(
      `INSERT INTO arena_payouts (user_id, amount, momo_number, network, status) VALUES ($1, $2, $3, $4, 'pending') RETURNING id, amount, requested_at`,
      [authUser.id, balance, user.momo, network]
    );
    
    await pool.query('UPDATE arena_users SET cash_balance = 0 WHERE id = $1', [authUser.id]);
    await pool.query(
      `INSERT INTO arena_transactions (user_id, type, description, amount, points, status) VALUES ($1, 'cashout', $2, $3, 0, 'pending')`,
      [authUser.id, `Withdrawal to ${user.momo}`, -balance]
    );
    
    res.json({
      id: payout.rows[0].id, amount: parseFloat(payout.rows[0].amount),
      requestedAt: payout.rows[0].requested_at, momo: user.momo, network,
      message: 'Withdrawal requested! Money sent within 24 hours. WhatsApp confirmation will follow.',
    });
  } catch (err) {
    console.error('Withdraw error:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
};
