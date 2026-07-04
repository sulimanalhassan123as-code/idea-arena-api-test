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
  return str.slice(0, maxLength).replace(/[<>]/g, '');
}

module.exports = { checkLoginRateLimit, sanitizeInput };
