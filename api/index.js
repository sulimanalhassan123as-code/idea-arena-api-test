// Vercel serverless entry point with error handling
const express = require('express');
const cors = require('cors');

const app = express();

app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.set('trust proxy', 1);

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'idea-arena-api', version: '1.0.0', time: new Date().toISOString() });
});

// Load routes with error handling
let authRoutes, ideasRoutes, walletRoutes, adminRoutes;
let loadError = null;

try {
  authRoutes = require('../src/routes/auth');
  ideasRoutes = require('../src/routes/ideas');
  walletRoutes = require('../src/routes/wallet');
  adminRoutes = require('../src/routes/admin');
} catch (e) {
  loadError = e.message;
}

if (loadError) {
  app.get('/api/debug', (req, res) => res.json({ error: loadError, stack: e?.stack }));
} else {
  app.use('/api/auth', authRoutes);
  app.use('/api/ideas', ideasRoutes);
  app.use('/api/wallet', walletRoutes);
  app.use('/api/admin', adminRoutes);
}

app.use((req, res) => res.status(404).json({ error: 'Endpoint not found' }));
app.use((err, req, res, next) => {
  console.error('Error:', err.message);
  res.status(500).json({ error: 'Internal server error', detail: err.message });
});

module.exports = app;
