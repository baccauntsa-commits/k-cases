import pg from 'pg';
import { config } from './config.js';

export const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseUrl && !/localhost|127\.0\.0\.1/.test(config.databaseUrl)
    ? { rejectUnauthorized: false }
    : undefined,
  max: 10,
});

export async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id            BIGINT PRIMARY KEY,          -- telegram id
      username      TEXT,
      first_name    TEXT,
      balance       INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
      age_ok        BOOLEAN NOT NULL DEFAULT FALSE,
      sub_bonus     BOOLEAN NOT NULL DEFAULT FALSE,
      last_open_at  BIGINT NOT NULL DEFAULT 0,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS tx (
      id         BIGSERIAL PRIMARY KEY,
      user_id    BIGINT NOT NULL,
      kind       TEXT NOT NULL,   -- open|buy|ad|sub|withdraw|refund
      amount_k   INTEGER NOT NULL,-- +/- K
      details    TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS tx_user_idx ON tx (user_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS withdrawals (
      id         BIGSERIAL PRIMARY KEY,
      user_id    BIGINT NOT NULL,
      amount_k   INTEGER NOT NULL,
      stars      INTEGER NOT NULL,
      status     TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','done','returned')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS wd_status_idx ON withdrawals (status, created_at DESC);
    CREATE TABLE IF NOT EXISTS ads (
      id         BIGSERIAL PRIMARY KEY,
      user_id    BIGINT NOT NULL,
      status     TEXT NOT NULL DEFAULT 'started' CHECK (status IN ('started','finished')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS ads_user_idx ON ads (user_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS payments (
      charge_id TEXT PRIMARY KEY,
      user_id   BIGINT NOT NULL,
      stars     INTEGER NOT NULL,
      k_amount  INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `);
}

export function tx(client, userId, kind, amountK, details = '') {
  return client.query(
    'INSERT INTO tx (user_id, kind, amount_k, details) VALUES ($1,$2,$3,$4)',
    [userId, kind, amountK, details]
  );
}
