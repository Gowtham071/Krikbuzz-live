const { Pool } = require('pg');
const config = require('./config');

const pool = new Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
  max: 10,
});
pool.on?.('error', (e) => console.error('postgres:', e.message));

const query = async (sql, params) => (await pool.query(sql, params)).rows;

/** Run fn inside one transaction on one connection. */
async function tx(fn) {
  const client = await pool.connect();
  const q = async (sql, params) => (await client.query(sql, params)).rows;
  try {
    await q('BEGIN');
    const result = await fn(q);
    await q('COMMIT');
    return result;
  } catch (e) {
    await q('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
     password TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan','admin')))`,
  `CREATE TABLE IF NOT EXISTS matches (id TEXT PRIMARY KEY, state JSONB NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS balls (
     match_id TEXT NOT NULL, seq INTEGER NOT NULL, innings INTEGER NOT NULL, over_no INTEGER NOT NULL,
     data JSONB NOT NULL, PRIMARY KEY (match_id, seq))`,
  `CREATE INDEX IF NOT EXISTS balls_innings ON balls (match_id, innings, over_no)`,
  `CREATE TABLE IF NOT EXISTS predictions (
     user_id INTEGER NOT NULL REFERENCES users(id), match_id TEXT NOT NULL,
     innings INTEGER NOT NULL, over_no INTEGER NOT NULL, bucket TEXT NOT NULL, points INTEGER,
     UNIQUE (user_id, match_id, innings, over_no))`,
  `CREATE TABLE IF NOT EXISTS chat (
     id SERIAL PRIMARY KEY, match_id TEXT NOT NULL, user_id INTEGER NOT NULL REFERENCES users(id),
     name TEXT NOT NULL, text TEXT NOT NULL, at TIMESTAMPTZ NOT NULL DEFAULT now())`,
  `CREATE TABLE IF NOT EXISTS summaries (
     match_id TEXT NOT NULL, innings INTEGER NOT NULL, data JSONB NOT NULL,
     PRIMARY KEY (match_id, innings))`,
];

async function migrate() {
  for (const sql of SCHEMA) await query(sql);
}

module.exports = { query, tx, migrate };
