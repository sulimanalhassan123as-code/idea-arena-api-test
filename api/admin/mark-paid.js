const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  
  const admin = getAuthUser(req);
  if (!admin || admin.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
  
  try {
    const { payoutId } = req.body;
    const pool = getPool();
    
    const payoutResult = await pool.query(
      'UPDATE arena_payouts SET status = $1, paid_at = NOW() WHERE id = $2 RETURNING user_id, amount, momo_number',
      ['paid', payoutId]
    );
    
    if (payoutResult.rows.length === 0) return res.status(404).json({ error: 'Payout not found' });
    
    const payout = payoutResult.rows[0];
    await pool.query('UPDATE arena_users SET lifetime_cashout = lifetime_cashout + $1 WHERE id = $2', [payout.amount, payout.user_id]);
    await pool.query("UPDATE arena_transactions SET status = 'paid' WHERE user_id = $1 AND type = 'cashout' AND status = 'pending'", [payout.user_id]);
    
    res.json({ success: true, message: `GH₵${payout.amount} marked as paid to ${payout.momo_number}` });
  } catch (err) {
    console.error('Mark paid error:', err.message);
    res.status(500).json({ error: 'Server error' });
  }
};
