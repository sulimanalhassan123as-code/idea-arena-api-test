// _lib/botprotection.js — hardened bot & abuse detection
const ipRequestCounts = new Map();

// Expanded bot UA detection
const BOT_PATTERNS = [
  'curl/', 'postman', 'python-requests', 'python/', 'wget/', 'bot/', 'spider/',
  'headless', 'puppeteer', 'selenium', 'scrapy', 'httpclient', 'go-http-client',
  'java/', 'okhttp/', 'axios/', 'node-fetch', 'got/', 'superagent', 'insomnia',
  'httpie', 'libwww', 'lwp-', 'apache-httpclient', 'php/', 'ruby', 'perl/',
  'zgrab', 'masscan', 'nmap', 'nikto', 'sqlmap', 'burp', 'dirbuster',
];

function isBotRequest(req) {
  const ua = (req.headers['user-agent'] || '').toLowerCase();

  // Empty or too-short UA
  if (ua.length < 20) return true;

  // Known bot patterns
  for (const p of BOT_PATTERNS) {
    if (ua.includes(p)) return true;
  }

  // Must look like a real browser
  const looksReal = ua.includes('mozilla') && (
    ua.includes('chrome') || ua.includes('safari') || ua.includes('firefox') || ua.includes('edge')
  );
  if (!looksReal) return true;

  // Missing typical browser headers
  const acceptHeader = req.headers['accept'] || '';
  if (!acceptHeader.includes('text/html') && !acceptHeader.includes('application/json') && !acceptHeader.includes('*/*')) return true;

  return false;
}

function checkIpRateLimit(ip, action, maxCount, windowMs) {
  const key = `${ip}_${action}`;
  const now = Date.now();

  if (!ipRequestCounts.has(key)) {
    ipRequestCounts.set(key, { count: 1, firstAt: now });
    return { allowed: true };
  }

  const record = ipRequestCounts.get(key);
  if (now - record.firstAt > windowMs) {
    ipRequestCounts.set(key, { count: 1, firstAt: now });
    return { allowed: true };
  }

  record.count++;
  if (record.count > maxCount) {
    return { allowed: false, retryAfter: Math.ceil((windowMs - (now - record.firstAt)) / 1000) };
  }

  return { allowed: true };
}

// Tightened: 2 signups per hour per IP (was 3)
function checkSignupRateLimit(ip) {
  return checkIpRateLimit(ip, 'signup', 2, 60 * 60 * 1000);
}

// 8 submissions per hour per IP
function checkSubmitRateLimit(ip) {
  return checkIpRateLimit(ip, 'submit', 8, 60 * 60 * 1000);
}

function getClientIp(req) {
  const forwarded = req.headers['x-forwarded-for'];
  const realIp = req.headers['x-real-ip'];
  return (forwarded?.split(',')[0] || realIp || req.socket?.remoteAddress || 'unknown').trim();
}

module.exports = { isBotRequest, checkSignupRateLimit, checkSubmitRateLimit, getClientIp };
