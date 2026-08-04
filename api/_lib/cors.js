// _lib/cors.js — hardened CORS, allows production + test domains
const ALLOWED_ORIGINS = [
  'https://ideaarena.vercel.app',
  'https://idea-arena-ui.vercel.app',
  'https://idea-arena-ui-test.vercel.app',
  'https://neverhide-vip.vercel.app',
  'https://neverhide-assistant.vercel.app',
];

function applyCors(req, res) {
  const origin = req.headers.origin || '';
  const allowed = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];

  res.setHeader('Access-Control-Allow-Origin', allowed);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return true;
  }
  return false;
}

module.exports = { applyCors };
