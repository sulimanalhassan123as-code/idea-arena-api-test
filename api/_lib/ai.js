const Groq = require('groq-sdk');

let groq;
function getGroq() {
  if (!groq) groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
  return groq;
}

// Only the most obvious AI-specific phrases — common words removed
const AI_PHRASES = [
  'delve into', 'it is worth noting', 'it\'s worth noting',
  'in the realm of', 'navigating the landscape', 'in the ecosystem of',
  'game-changer', 'paradigm shift', 'synergy', 'multifaceted',
  'underpin', 'underscore', 'pivotal role', 'intricacies',
  'comprehensive understanding', 'holistic approach',
];

function heuristicCheck(text) {
  const lowerText = text.toLowerCase();
  const words = text.split(/\s+/).filter(w => w.length > 0);
  const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0);
  
  const aiPhraseHits = AI_PHRASES.filter(phrase => lowerText.includes(phrase));
  const aiPhraseScore = Math.min(40, aiPhraseHits.length * 12);
  
  const sentenceLengths = sentences.map(s => s.split(/\s+/).filter(w => w.length > 0).length);
  const meanLen = sentenceLengths.reduce((a, b) => a + b, 0) / Math.max(1, sentenceLengths.length);
  const variance = sentenceLengths.reduce((sum, len) => sum + Math.pow(len - meanLen, 2), 0) / Math.max(1, sentenceLengths.length);
  const stdDev = Math.sqrt(variance);
  const varianceScore = (stdDev < 2 && meanLen > 22) ? 20 : (stdDev < 3 && meanLen > 25) ? 10 : 0;
  
  const formalWords = ['furthermore', 'moreover', 'consequently', 'subsequently', 'nevertheless', 'notwithstanding'];
  const formalHits = formalWords.filter(w => lowerText.includes(w));
  const formalityScore = Math.min(15, formalHits.length * 6);
  
  // Personal indicators — STRONG signal of human writing
  const personalIndicators = [
    'i ', 'my ', 'me ', 'we ', 'our ', "i'm", "i've", "i'll",
    'ghana', 'accra', 'kumasi', 'takoradi', 'tamale', 'tema', 'capecoast',
    'gh₵', 'cedis', 'cedi', 'momo', 'mobile money',
    'town', 'village', 'community', 'market',
    'my friend', 'my family', 'my mother', 'my father', 'my brother', 'my sister',
    'street', 'junction', 'lorry station', 'trotro', 'tro-tro',
    'church', 'mosque', 'school', 'university',
  ];
  const personalHits = personalIndicators.filter(w => lowerText.includes(w));
  const personalScore = Math.max(-40, -(personalHits.length * 12));
  
  const wordCount = words.length;
  const lengthAdjustment = wordCount < 40 ? -15 : wordCount < 60 ? -8 : 0;
  
  const informalIndicators = ['gonna', 'wanna', 'cos', 'bcos', 'stuff', 'guys', 'lol', 'honestly', 'tbh', 'na ', 'dey ', 'abi', 'chas'];
  const informalHits = informalIndicators.filter(w => lowerText.includes(w));
  const informalScore = Math.max(-25, -(informalHits.length * 10));
  
  const totalScore = Math.max(0, Math.min(100, aiPhraseScore + varianceScore + formalityScore + personalScore + lengthAdjustment + informalScore));
  
  return { 
    score: totalScore, 
    aiPhrases: aiPhraseHits, 
    personalHits, 
    informalHits,
    wordCount,
  };
}

async function groqDetection(text) {
  try {
    const response = await getGroq().chat.completions.create({
      messages: [{
        role: 'user',
        content: `You are a conservative AI content detector. Your default assumption is that the text is HUMAN-WRITTEN unless there is overwhelming evidence of AI generation.

Only flag as AI if you see MULTIPLE strong indicators:
- Robotic, overly uniform sentence structure with no personal voice
- Heavy use of AI-typical phrases (delve, furthermore, moreover, it is worth noting, paradigm, synergy)
- No personal anecdotes, local references, or informal language
- Perfectly polished prose with zero typos or casual language

Do NOT flag as AI just because:
- The text is well-written or clear
- It uses words like "optimize", "innovative", "leverage" (normal people use these)
- Sentences are somewhat long
- The text is short or simple
- There are minor grammar issues (humans make these too)

Text to analyze: """${text}"""

Respond in JSON ONLY: {"isAi": true/false, "confidence": 0-100, "reasons": ["reason1", ...]}
Remember: when in doubt, say human (isAi: false).`
      }],
      model: 'llama-3.3-70b-versatile',
      temperature: 0.1,
      max_tokens: 300,
      response_format: { type: 'json_object' },
    });
    return JSON.parse(response.choices[0]?.message?.content);
  } catch (e) {
    return { isAi: null, confidence: 0, reasons: ['Detection service error'], error: true };
  }
}

async function scoreIdea(problem, solution, revenue, cost) {
  try {
    const response = await getGroq().chat.completions.create({
      messages: [{
        role: 'user',
        content: `Score this business idea submitted by a young entrepreneur in Ghana (0-100 each):
Originality, Clarity, Feasibility, Income Potential.

PROBLEM: ${problem}
SOLUTION: ${solution}
REVENUE: ${revenue}
COST: ${cost}

Write feedback like a warm, encouraging local mentor talking directly to the person who submitted this idea (use "you"/"your idea") — not like a formal exam grader. Rules for the feedback:
- Start with something genuine you liked about it, even for weaker ideas — there's always something real to point to.
- Give exactly ONE concrete, practical suggestion to make it stronger (specific to THEIR idea, not generic advice).
- Keep it short: 1-2 sentences, plain conversational English, no jargon, no bullet points.
- Never be sarcastic, condescending, or overly formal. Sound like someone rooting for them.

Respond JSON ONLY: {"originality":0-100,"clarity":0-100,"feasibility":0-100,"income_potential":0-100,"overall_score":0-100,"feedback":"brief, warm, and specific to their idea"}`
      }],
      model: 'llama-3.3-70b-versatile',
      temperature: 0.4,
      max_tokens: 300,
      response_format: { type: 'json_object' },
    });
    return JSON.parse(response.choices[0]?.message?.content);
  } catch (e) {
    return {
      originality: 50, clarity: 55, feasibility: 50, income_potential: 45,
      overall_score: 50, feedback: "We couldn't fully score this one right now, but thanks for submitting — keep the ideas coming!",
    };
  }
}

async function detectAndScore(problem, solution, revenue, cost) {
  const fullText = `${problem} ${solution} ${revenue}`;
  const heuristics = heuristicCheck(fullText);
  const groqResult = await groqDetection(fullText);
  
  let isAi = false, confidence = 0, reasons = [];
  
  if (groqResult.isAi !== null && !groqResult.error) {
    // Groq gave a verdict — use it but with conservative threshold
    isAi = groqResult.isAi && groqResult.confidence >= 80;
    confidence = groqResult.confidence;
    reasons = groqResult.reasons || [];
    
    // Only override Groq's "human" verdict if heuristics are EXTREMELY high
    if (!isAi && heuristics.score >= 85 && heuristics.personalHits.length === 0) {
      isAi = true;
      confidence = Math.max(confidence, heuristics.score);
      reasons.push('Strong statistical AI patterns detected');
    }
    
    // If Groq says AI but text has strong personal indicators, trust human signals
    if (isAi && heuristics.personalHits.length >= 2) {
      isAi = false;
      confidence = Math.min(confidence, 40);
      reasons.push('Personal and local indicators confirm human authorship');
    }
  } else {
    // Groq failed — use heuristics only with HIGH threshold
    isAi = heuristics.score >= 75;
    confidence = heuristics.score;
    reasons = heuristics.aiPhrases.length > 0
      ? [`AI phrases: ${heuristics.aiPhrases.join(', ')}`]
      : (isAi ? ['Statistical patterns suggest AI generation'] : []);
  }
  
  // Final safety: strong personal indicators = never flag as AI
  if (isAi && heuristics.personalHits.length >= 3) {
    isAi = false;
    confidence = Math.min(confidence, 30);
    reasons = ['Personal and local context confirmed human authorship'];
  }
  
  let scores = null;
  if (!isAi) {
    scores = await scoreIdea(problem, solution, revenue, cost);
  } else {
    scores = { originality: 0, clarity: 0, feasibility: 0, income_potential: 0, overall_score: 0, feedback: 'Flagged as AI-generated' };
  }
  
  return { isAi, confidence, reasons, aiPhrases: heuristics.aiPhrases, scores };
}

module.exports = { detectAndScore, heuristicCheck, groqDetection, scoreIdea };
