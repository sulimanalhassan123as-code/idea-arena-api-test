const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

function signToken(payload, expiresIn = '365d') {
  return jwt.sign(payload, process.env.JWT_SECRET, { expiresIn });
}

function verifyToken(token) {
  try {
    return jwt.verify(token, process.env.JWT_SECRET);
  } catch {
    return null;
  }
}

function getAuthUser(req) {
  const authHeader = req.headers['authorization'] || req.headers.authorization;
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) return null;
  return verifyToken(token);
}

function hashPassword(password) {
  return bcrypt.hashSync(password, 10);
}

function comparePassword(password, hash) {
  return bcrypt.compareSync(password, hash);
}

function extractFingerprint(req) {
  const ua = req.headers['user-agent'] || 'unknown';
  const lang = req.headers['accept-language'] || 'unknown';
  const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress || 'unknown';
  const fpData = req.body?._fp || {};
  
  const fingerprintStr = JSON.stringify({
    ua, lang,
    screen: fpData.screen || '',
    timezone: fpData.timezone || '',
    platform: fpData.platform || '',
    canvasHash: fpData.canvasHash || '',
  });
  
  let hash = 0;
  for (let i = 0; i < fingerprintStr.length; i++) {
    const char = fingerprintStr.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  
  return {
    hash: 'fp_' + Math.abs(hash).toString(36) + '_' + (fpData.canvasHash?.slice(0, 8) || 'nocanvas'),
    raw: { ua, lang, ip, ...fpData },
    ip,
  };
}


function getAdminUser(req) {
  const user = getAuthUser(req);
  if (!user) return null;
  if (user.role !== 'admin') return null;
  return user;
}

module.exports = { signToken, verifyToken, getAuthUser, getAdminUser, hashPassword, comparePassword, extractFingerprint };
