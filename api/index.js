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

app.use('/api/auth', require('../src/routes/auth'));
app.use('/api/ideas', require('../src/routes/ideas'));
app.use('/api/wallet', require('../src/routes/wallet'));
app.use('/api/admin', require('../src/routes/admin'));

app.use((req, res) => res.status(404).json({ error: 'Endpoint not found' }));
app.use((err, req, res, next) => {
  console.error('Error:', err.message);
  res.status(500).json({ error: 'Internal server error' });
});

module.exports = app;
