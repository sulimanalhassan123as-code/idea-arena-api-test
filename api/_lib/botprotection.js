// Bot detection and IP-based rate limiting for Vercel serverless

const ipRequestCounts = new Map();

function isBotRequest(req) {
  const ua = (req.headers['user-agent'] || '').toLowerCase();
  // Block common bot/curl/postman patterns
  const botPatterns = ['curl/', 'postman', 'python-requests', 'wget/', 'bot/', 'headless', 'puppeteer', 'selenium', 'scrapy', 'httpclient', 'go-http-client', 'java/', 'okhttp/'];
  for (const p of botPatterns) {
    if (ua.includes(p)) return true;
  }
  // Block empty or suspiciously short user agents
  if (ua.length < 20) return true;
  // Must look like a real browser
  if (!ua.includes('mozilla') && !ua.includes('chrome') && !ua.includes('safari') && !ua.includes('firefox')) return true;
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

// Check signup rate limit - max 3 signups per hour per IP
function checkSignupRateLimit(ip) {
  return checkIpRateLimit(ip, 'signup', 3, 60 * 60 * 1000);
}

// Check submit rate limit - max 10 submissions per hour per IP
function checkSubmitRateLimit(ip) {
  return checkIpRateLimit(ip, 'submit', 10, 60 * 60 * 1000);
}

function getClientIp(req) {
  return req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';
}

module.exports = { isBotRequest, checkSignupRateLimit, checkSubmitRateLimit, getClientIp };
