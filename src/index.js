// Idea Arena API — Main server
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
require('dotenv').config();

const app = express();

// Security
app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({
  origin: true, // Allow all origins (adjust later)
  credentials: true,
}));
app.use(express.json({ limit: '1mb' }));

// Trust proxy (for correct IP detection behind Render's proxy)
app.set('trust proxy', 1);

// Health check
// Admin key (fallback for local dev)
if (!process.env.ADMIN_KEY) process.env.ADMIN_KEY = 'ia-owner-2026-nh';

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'idea-arena-api', version: '1.0.0', time: new Date().toISOString() });
});

// Routes
app.use('/api/auth', require('./routes/auth'));
app.use('/api/ideas', require('./routes/ideas'));
app.use('/api/wallet', require('./routes/wallet'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/announcements', require('./routes/announcements'));

// 404 handler
app.use((req, res) => {
  res.status(404).json({ error: 'Endpoint not found' });
});

// Error handler
app.use((err, req, res, next) => {
  console.error('Unhandled error:', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, '0.0.0.0', () => {
  console.log(`🚀 Idea Arena API running on port ${PORT}`);
  console.log(`📍 Environment: ${process.env.NODE_ENV || 'development'}`);

  // Self-ping every 14 minutes to prevent Render free tier from sleeping
  if (process.env.NODE_ENV === 'production') {
    const https = require('https');
    const SELF_URL = process.env.RENDER_EXTERNAL_URL || 'https://idea-arena-api.onrender.com';
    setInterval(() => {
      https.get(`${SELF_URL}/api/health`, (res) => {
        console.log(`[Keep-alive] ping OK — ${new Date().toISOString()}`);
        res.resume();
      }).on('error', (err) => {
        console.warn('[Keep-alive] ping failed:', err.message);
      });
    }, 14 * 60 * 1000); // every 14 minutes
    console.log('🔔 Keep-alive pinger started (every 14 min)');
  }
});
