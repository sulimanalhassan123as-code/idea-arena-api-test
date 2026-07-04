const Groq = require('groq-sdk');

let groq;
function getGroq() {
  if (!groq) groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
  return groq;
}

const AI_PHRASES = [
  'delve into', 'delve', 'furthermore', 'moreover', 'additionally',
  'it is worth noting', 'comprehensive', 'leverage', 'paradigm', 'robust',
  'innovative', 'cutting-edge', 'seamless', 'holistic', 'streamline',
  'optimize', 'facilitate', 'embark', 'realm', 'landscape', 'ecosystem',
  'synergy', 'game-changer', 'disruptive', 'scalable', 'next-generation',
  'transformative', 'empower', 'harness', 'cultivate', 'navigate',
  'underpin', 'underscore', 'pivotal', 'intricacies', 'multifaceted',
];

function heuristicCheck(text) {
  const lowerText = text.toLowerCase();
  const words = text.split(/\s+/).filter(w => w.length > 0);
  const sentences = text.split(/[.!?]+/).filter(s => s.trim().length > 0);
  
  const aiPhraseHits = AI_PHRASES.filter(phrase => lowerText.includes(phrase));
  const aiPhraseScore = Math.min(100, aiPhraseHits.length * 15);
  
  const avgSentenceLen = words.length / Math.max(1, sentences.length);
  const lengthScore = avgSentenceLen > 25 ? 30 : avgSentenceLen > 20 ? 15 : 0;
  
  const sentenceLengths = sentences.map(s => s.split(/\s+/).filter(w => w.length > 0).length);
  const meanLen = sentenceLengths.reduce((a, b) => a + b, 0) / Math.max(1, sentenceLengths.length);
  const variance = sentenceLengths.reduce((sum, len) => sum + Math.pow(len - meanLen, 2), 0) / Math.max(1, sentenceLengths.length);
  const stdDev = Math.sqrt(variance);
  const varianceScore = stdDev < 3 ? 25 : stdDev < 5 ? 10 : 0;
  
  const formalWords = ['therefore', 'thus', 'hence', 'consequently', 'subsequently', 'nevertheless'];
  const formalHits = formalWords.filter(w => lowerText.includes(w));
  const formalityScore = Math.min(20, formalHits.length * 8);
  
  const personalIndicators = ['i ', 'my ', 'me ', 'we ', 'our ', 'ghana', 'accra', 'kumasi', 'takoradi', 'gh₵', 'cedis', 'momo', 'town', 'village', 'my friend', 'my family'];
  const personalHits = personalIndicators.filter(w => lowerText.includes(w));
  const personalScore = Math.max(0, 20 - personalHits.length * 5);
  
  const totalScore = Math.min(100, aiPhraseScore + lengthScore + varianceScore + formalityScore + personalScore);
  
  return { score: totalScore, aiPhrases: aiPhraseHits };
}

async function groqDetection(text) {
  try {
    const response = await getGroq().chat.completions.create({
      messages: [{
        role: 'user',
        content: `You are an AI content detector. Analyze this text and determine if it was written by a human or AI.

Consider: vocabulary patterns, sentence structure, personal voice, common AI phrases, naturalness.

Text: """${text}"""

Respond in JSON ONLY: {"isAi": true/false, "confidence": 0-100, "reasons": ["reason1", ...]}`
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
        content: `Score this business idea for a Ghana-based platform (0-100 each):
Originality, Clarity, Feasibility, Income Potential.

PROBLEM: ${problem}
SOLUTION: ${solution}
REVENUE: ${revenue}
COST: ${cost}

Respond JSON ONLY: {"originality":0-100,"clarity":0-100,"feasibility":0-100,"income_potential":0-100,"overall_score":0-100,"feedback":"brief"}`
      }],
      model: 'llama-3.3-70b-versatile',
      temperature: 0.3,
      max_tokens: 300,
      response_format: { type: 'json_object' },
    });
    return JSON.parse(response.choices[0]?.message?.content);
  } catch (e) {
    return {
      originality: 50, clarity: 55, feasibility: 50, income_potential: 45,
      overall_score: 50, feedback: 'Fallback scoring',
    };
  }
}

async function detectAndScore(problem, solution, revenue, cost) {
  const fullText = `${problem} ${solution} ${revenue}`;
  const heuristics = heuristicCheck(fullText);
  const groqResult = await groqDetection(fullText);
  
  let isAi = false, confidence = 0, reasons = [];
  
  if (groqResult.isAi !== null && !groqResult.error) {
    isAi = groqResult.isAi;
    confidence = groqResult.confidence;
    reasons = groqResult.reasons || [];
    if (heuristics.score > 60 && !isAi) {
      isAi = true;
      confidence = Math.max(confidence, heuristics.score);
      reasons.push('Heuristic analysis detected AI patterns');
    }
  } else {
    isAi = heuristics.score > 50;
    confidence = heuristics.score;
    reasons = heuristics.aiPhrases.length > 0
      ? [`AI phrases: ${heuristics.aiPhrases.join(', ')}`]
      : ['Statistical patterns suggest AI generation'];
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
