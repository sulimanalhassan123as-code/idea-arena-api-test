const { getPool } = require('../_lib/db');
const { getAuthUser } = require('../_lib/auth');
const { detectAndScore } = require('../_lib/ai');
const { applyCors } = require('../_lib/cors');
const { sanitizeInput } = require('../_lib/security');
const { isBotRequest, checkSubmitRateLimit, getClientIp } = require('../_lib/botprotection');

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  const action = req.query.action;
  
  if (action === 'tiers') {
    try {
      const pool = getPool();
      const result = await pool.query('SELECT * FROM test_arena_reward_tiers ORDER BY sort_order');
      return res.json(result.rows.map(t => ({ id: t.id, label: t.label, minScore: t.min_score, points: t.points, cash: parseFloat(t.cash), icon: t.icon, color: t.color })));
    } catch (err) { return res.status(500).json({ error: 'Server error' }); }
  }
  
  if (action === 'submit' && req.method === 'POST') {
    const authUser = getAuthUser(req);
    if (!authUser) return res.status(401).json({ error: 'Not authenticated' });
    
    // Bot protection
    const clientIp = getClientIp(req);
    if (isBotRequest(req)) return res.status(403).json({ error: 'Access denied' });
    const submitLimit = checkSubmitRateLimit(clientIp);
    if (!submitLimit.allowed) return res.status(429).json({ error: 'Too many submissions from this device. Try again later.' });
    
    try {
      const { category, problem, solution, revenue, cost } = req.body;
      if (!category || !problem || !solution || !revenue || !cost) return res.status(400).json({ error: 'All fields required' });
      if (problem.length < 20 || solution.length < 20) return res.status(400).json({ error: 'Please provide more detail' });
      if (problem.length > 500 || solution.length > 500 || revenue.length > 300 || cost.length > 300) return res.status(400).json({ error: 'Input too long' });
      // Sanitize all text inputs
      const cleanProblem = sanitizeInput(problem, 500);
      const cleanSolution = sanitizeInput(solution, 500);
      const cleanRevenue = sanitizeInput(revenue, 300);
      const cleanCost = sanitizeInput(cost, 300);
      
      const pool = getPool();
      const userResult = await pool.query('SELECT status, suspended_until, submissions_today, last_submission_date, rank FROM test_arena_users WHERE id = $1', [authUser.id]);
      if (userResult.rows.length === 0) return res.status(404).json({ error: 'User not found' });
      
      const dbUser = userResult.rows[0];
      if (dbUser.status === 'suspended' && dbUser.suspended_until && new Date(dbUser.suspended_until) > new Date()) {
        return res.status(403).json({ error: `Suspended until ${new Date(dbUser.suspended_until).toLocaleString()}` });
      }
      
      const today = new Date().toISOString().split('T')[0];
      let submissionsToday = dbUser.submissions_today;
      if (dbUser.last_submission_date !== today) {
        await pool.query('UPDATE test_arena_users SET submissions_today = 0, last_submission_date = $1 WHERE id = $2', [today, authUser.id]);
        submissionsToday = 0;
      }
      const rankLimits = { Bronze: 5, Silver: 7, Gold: 10, Diamond: 15 };
      const limit = rankLimits[dbUser.rank] || 5;
      if (submissionsToday >= limit) return res.status(429).json({ error: 'Daily limit reached', limit, used: submissionsToday });
      
      const detection = await detectAndScore(cleanProblem, cleanSolution, cleanRevenue, cleanCost);
      
      let status = 'pending', aiLabel = 'human';
      let suspended = false;
      if (detection.isAi) {
        // Only auto-suspend on HIGH confidence (85+) — lower confidence just flags for review
        if (detection.confidence >= 85) {
          status = 'flagged';
          aiLabel = 'ai';
          suspended = true;
          // Get current offense count for progressive suspension
          const offResult = await pool.query('SELECT offenses FROM test_arena_users WHERE id = $1', [authUser.id]);
          const offenses = (offResult.rows[0]?.offenses || 0) + 1;
          const suspendHours = offenses === 1 ? 1 : 24; // 1hr first, 24hr second+
          await pool.query('UPDATE test_arena_users SET offenses = $1, status = $2, suspended_until = $3 WHERE id = $4', 
            [offenses, 'suspended', new Date(Date.now() + suspendHours * 3600000), authUser.id]);
        } else {
          // Low confidence AI flag — mark for admin review but don't suspend
          status = 'flagged';
          aiLabel = 'ai';
        }
      }
      
      const result = await pool.query(
        `INSERT INTO test_arena_ideas (user_id, category, problem, solution, revenue, cost, ai_score, ai_detection, detection_confidence, originality, clarity, feasibility, income_potential, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id, status`,
        [authUser.id, sanitizeInput(category, 50), cleanProblem, cleanSolution, cleanRevenue, cleanCost, detection.scores.overall_score, aiLabel, detection.confidence, detection.scores.originality, detection.scores.clarity, detection.scores.feasibility, detection.scores.income_potential, status]
      );
      await pool.query('UPDATE test_arena_users SET submissions_today = submissions_today + 1, last_submission_date = CURRENT_DATE WHERE id = $1', [authUser.id]);
      
      // Send direct Telegram notification (free, no credits)
      try {
        const userRow = await pool.query('SELECT name, whatsapp FROM test_arena_users WHERE id = $1', [authUser.id]);
        const uName = userRow.rows[0]?.name || 'Unknown';
        const uWhatsapp = userRow.rows[0]?.whatsapp || 'N/A';
        const botToken = process.env.TELEGRAM_BOT_TOKEN;
        const chatId = process.env.TELEGRAM_CHAT_ID;
        if (botToken && chatId) {
          const aiFlag = detection.isAi ? 'YES' : 'No';
          // Plain text — no parse_mode, so no MarkdownV2 escaping headaches / silent failures
          const msgText = `New Idea Submission!
Name: ${uName}
WhatsApp: ${uWhatsapp}
Category: ${sanitizeInput(category, 50)}
Score: ${detection.scores.overall_score}/100
AI Flagged: ${aiFlag}
Status: ${result.rows[0].status}

Review at ideaarena.vercel.app -> type 'arena' for admin panel`;
          fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              chat_id: chatId,
              text: msgText
            })
          }).then(async (r) => {
            if (!r.ok) {
              const errBody = await r.text().catch(() => '');
              console.error('Telegram notify failed:', r.status, errBody);
            }
          }).catch((e) => console.error('Telegram notify error:', e.message));
        }
      } catch (e) { /* notification error — don't block submission */ }

      // Encouraging WhatsApp nudge for non-tech categories — they're still welcome,
      // just a heads-up that Technology & Software ideas tend to score/earn more.
      try {
        const cat = sanitizeInput(category, 50);
        if (cat !== 'Technology & Software') {
          const userRow2 = await pool.query('SELECT name, whatsapp FROM test_arena_users WHERE id = $1', [authUser.id]);
          const uName2 = userRow2.rows[0]?.name || 'there';
          const uWhatsapp2 = userRow2.rows[0]?.whatsapp;
          const bridgeUrl = process.env.WA_BRIDGE_URL;
          const bridgeSecret = process.env.WA_BRIDGE_SECRET;
          if (uWhatsapp2 && bridgeUrl && bridgeSecret) {
            const firstName = uName2.split(' ')[0];
            const dmText = `Hey ${firstName}! 🙌 Thanks for submitting your "${cat}" idea on Idea Arena — really appreciate you sharing it.

Quick heads up so you can maximize your points: ideas in the *Technology & Software* category tend to score and earn higher on our arena right now, since that's our current focus area. Your idea is still valid and under review either way!

If you've got a tech angle too, feel free to submit that one as well — more chances to climb the ranks 🚀`;
            fetch(`${bridgeUrl}/dm/send`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'x-bridge-secret': bridgeSecret },
              body: JSON.stringify({ number: uWhatsapp2, message: dmText })
            }).catch((e) => console.error('WA encouragement DM error:', e.message));
          }
        }
      } catch (e) { /* encouragement DM error — never block submission */ }
      
      res.json({ id: result.rows[0].id, status: result.rows[0].status, isAi: detection.isAi, confidence: detection.confidence, reasons: detection.reasons, scores: detection.scores, suspended });
    } catch (err) {
      console.error('Submit error:', err.message);
      res.status(500).json({ error: 'Server error' });
    }
    return;
  }
  
  if (action === 'my') {
    const user = getAuthUser(req);
    if (!user) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const pool = getPool();
      const result = await pool.query(
        `SELECT id, category, problem, solution, ai_score, ai_detection, detection_confidence, originality, clarity, feasibility, income_potential, status, points_awarded, cash_awarded, submitted_at, reviewed_at FROM test_arena_ideas WHERE user_id = $1 ORDER BY submitted_at DESC`,
        [user.id]
      );
      res.json(result.rows.map(r => ({ id: r.id, category: r.category, problem: r.problem, solution: r.solution, aiScore: r.ai_score, aiDetection: r.ai_detection, detectionConfidence: r.detection_confidence, originality: r.originality, clarity: r.clarity, feasibility: r.feasibility, incomePotential: r.income_potential, status: r.status, pointsAwarded: r.points_awarded, cashAwarded: parseFloat(r.cash_awarded), submittedAt: r.submitted_at, reviewedAt: r.reviewed_at })));
    } catch (err) { res.status(500).json({ error: 'Server error' }); }
    return;
  }
  
  res.status(404).json({ error: 'Unknown ideas endpoint' });
};
