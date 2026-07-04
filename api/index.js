// Vercel serverless entry point — no dotenv needed (Vercel injects env vars)
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');

const app = express();

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '1mb' }));
app.set('trust proxy', 1);

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'idea-arena-api', version: '1.0.0', time: new Date().toISOString() });
});

// Load routes
const authRoutes = require('../src/routes/auth');
const ideasRoutes = require('../src/routes/ideas');
const walletRoutes = require('../src/routes/wallet');
const adminRoutes = require('../src/routes/admin');

app.use('/api/auth', authRoutes);
app.use('/api/ideas', ideasRoutes);
app.use('/api/wallet', walletRoutes);
app.use('/api/admin', adminRoutes);

app.use((req, res) => res.status(404).json({ error: 'Endpoint not found' }));
app.use((err, req, res, next) => {
  console.error('Error:', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;
