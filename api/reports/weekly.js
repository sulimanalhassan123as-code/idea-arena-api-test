const { getPool } = require('../_lib/db');
const { applyCors } = require('../_lib/cors');

// Internal endpoint — protected by REPORTS_SECRET env var
// Called by the weekly automation to generate the Idea Intelligence report
// and push it to Telegram.

async function sendTg(botToken, chatId, text) {
  await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, parse_mode: 'HTML' })
  });
}

function chunkMsg(msg, maxLen = 4000) {
  const chunks = [];
  let cur = '';
  for (const line of msg.split('\n')) {
    if ((cur + '\n' + line).length > maxLen) { chunks.push(cur); cur = line; }
    else { cur = cur ? cur + '\n' + line : line; }
  }
  if (cur) chunks.push(cur);
  return chunks;
}

module.exports = async (req, res) => {
  if (applyCors(req, res)) return;
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });

  const secret = process.env.REPORTS_SECRET;
  const authHeader = req.headers['x-reports-secret'] || req.body?.secret;
  if (secret && authHeader !== secret) return res.status(403).json({ error: 'Forbidden' });

  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  const groqKey = process.env.GROQ_API_KEY;

  try {
    const pool = getPool();

    // Ideas from last 30 days with AI scores
    const since = new Date(Date.now() - 30 * 86400000).toISOString();
    const ideasRes = await pool.query(
      `SELECT category, problem, solution, revenue, cost, ai_score, status, submitted_at
       FROM test_arena_ideas WHERE ai_score > 0 AND submitted_at >= $1
       ORDER BY ai_score DESC LIMIT 200`,
      [since]
    );
    const ideas = ideasRes.rows;

    // User stats
    const usersRes = await pool.query(`SELECT name, cash_balance, status, created_at FROM test_arena_users WHERE status != 'banned'`);
    const users = usersRes.rows;

    const newUsersThisWeek = users.filter(u => new Date(u.created_at) > new Date(Date.now() - 7 * 86400000)).length;
    const readyToWithdraw = users.filter(u => parseFloat(u.cash_balance) >= 20 && u.status === 'active');

    // Category breakdown
    const cats = {};
    for (const idea of ideas) cats[idea.category] = (cats[idea.category] || 0) + 1;
    const topCats = Object.entries(cats).sort((a, b) => b[1] - a[1]).slice(0, 5);
    const avgScore = ideas.length ? Math.round(ideas.reduce((s, i) => s + (i.ai_score || 0), 0) / ideas.length) : 0;

    const sample = ideas.slice(0, 40).map((idea, i) =>
      `#${i + 1} [${idea.category}] score:${idea.ai_score}\nProblem: ${idea.problem}\nSolution: ${idea.solution}\nRevenue: ${idea.revenue}\nCost: ${idea.cost}`
    ).join('\n\n');

    // Groq analysis
    let analysis = 'Analysis unavailable — check GROQ_API_KEY.';
    if (groqKey && ideas.length > 0) {
      const groqResp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${groqKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          max_tokens: 1200,
          temperature: 0.4,
          messages: [
            {
              role: 'system',
              content: `You are writing a weekly business intelligence report for Suleiman "Never Hide" Alhassan, owner of Idea Arena — Ghana's idea competition platform. Pick TOP 3-5 genuinely practical, low-cost ideas with real demand in Ghana. For each: one-line paraphrase, why it's a strong bet, one honest risk. Add a "Market Pulse" section (1-2 trends). Add "Action Items" (1-3 bullets max). Use Telegram HTML only (<b>, <i>, line breaks). Be scannable and direct.`
            },
            {
              role: 'user',
              content: `Stats: ${ideas.length} scored ideas this period, avg score ${avgScore}/100.\nTop categories: ${topCats.map(([c, n]) => `${c} (${n})`).join(', ')}.\n\nTop ideas:\n\n${sample}`
            }
          ]
        })
      });
      const gd = await groqResp.json();
      analysis = gd.choices?.[0]?.message?.content || analysis;
    }

    const dateStr = new Date().toLocaleDateString('en-GH', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    const withdrawList = readyToWithdraw.length
      ? readyToWithdraw.slice(0, 5).map(u => `  · ${u.name} — GH₵${parseFloat(u.cash_balance).toFixed(2)}`).join('\n')
      : '  None right now';

    const msg = `📊 <b>Weekly Idea Intelligence Report</b>\n<i>${dateStr}</i>\n\n<b>Platform Stats (last 7 days)</b>\n👥 New users: <b>${newUsersThisWeek}</b>\n💡 Ideas analysed (30d): <b>${ideas.length}</b>\n📈 Avg AI score: <b>${avgScore}/100</b>\n🏆 Top categories: ${topCats.map(([c]) => c).join(', ')}\n\n<b>💰 Users Ready to Withdraw</b>\n${withdrawList}\n\n<b>🧠 AI Analysis</b>\n\n${analysis}`;

    if (botToken && chatId) {
      for (const chunk of chunkMsg(msg)) {
        await sendTg(botToken, chatId, chunk);
      }
    }

    return res.json({ ok: true, ideasAnalyzed: ideas.length, usersReady: readyToWithdraw.length, newUsers: newUsersThisWeek });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};
