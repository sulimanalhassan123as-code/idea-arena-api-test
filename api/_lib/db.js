const { Pool } = require('pg');

let pool;

function getPool() {
  if (!pool) {
    // Switch to transaction-mode pooler (port 6543) for serverless compatibility
    // Session mode (port 5432) has only 15 connection limit — causes EMAXCONNSESSION
    let connStr = process.env.DATABASE_URL;
    if (connStr && connStr.includes('pooler.supabase.com:5432')) {
      connStr = connStr.replace(':5432', ':6543');
    }
    pool = new Pool({
      connectionString: connStr,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
      max: 3,
      idleTimeoutMillis: 10000,
      connectionTimeoutMillis: 10000,
    });
  }
  return pool;
}

module.exports = { getPool };
