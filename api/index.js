// Minimal Express test on Vercel
const express = require('express');
const app = express();

app.use(express.json());

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', message: 'Express works on Vercel!' });
});

module.exports = app;
