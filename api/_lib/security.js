const loginAttempts = new Map();

function checkLoginRateLimit(ip) {
  const key = `login_${ip}`;
  const now = Date.now();
  const windowMs = 15 * 60 * 1000;
  const maxAttempts = 10;
  
  if (!loginAttempts.has(key)) {
    loginAttempts.set(key, { count: 1, firstAt: now });
    return { allowed: true };
  }
  
  const record = loginAttempts.get(key);
  if (now - record.firstAt > windowMs) {
    loginAttempts.set(key, { count: 1, firstAt: now });
    return { allowed: true };
  }
  
  record.count++;
  if (record.count > maxAttempts) {
    return { allowed: false, retryAfter: Math.ceil((windowMs - (now - record.firstAt)) / 1000) };
  }
  
  return { allowed: true };
}

function sanitizeInput(str, maxLength = 500) {
  if (typeof str !== 'string') return '';
  // Strip HTML tags, script tags, and dangerous characters
  return str.slice(0, maxLength)
    .replace(/[<>]/g, '')           // HTML tags
    .replace(/javascript:/gi, '')   // JS protocol
    .replace(/on\w+=/gi, '')       // Event handlers
    .replace(/<script/gi, '');      // Script tags (case-insensitive)
}

module.exports = { checkLoginRateLimit, sanitizeInput };
