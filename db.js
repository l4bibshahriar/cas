'use strict';
const { DatabaseSync } = require('node:sqlite');
const { mkdirSync } = require('node:fs');
const path = require('node:path');

function openDb(file) {
  if (file !== ':memory:') mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS users(
      id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      salt TEXT NOT NULL, pass TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'player',
      balance INTEGER NOT NULL DEFAULT 0 CHECK(balance >= 0), banned INTEGER NOT NULL DEFAULT 0,
      display_name TEXT NOT NULL, avatar TEXT NOT NULL DEFAULT '🎩', bio TEXT NOT NULL DEFAULT '',
      daily_limit INTEGER, pending_limit INTEGER, pending_at INTEGER, break_until INTEGER NOT NULL DEFAULT 0,
      last_bonus INTEGER NOT NULL DEFAULT 0, must_change INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions(
      token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS bets(
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), game TEXT NOT NULL,
      bet INTEGER NOT NULL, payout INTEGER NOT NULL, detail TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS bets_user ON bets(user_id, created_at);
    CREATE TABLE IF NOT EXISTS ledger(
      id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), amount INTEGER NOT NULL,
      reason TEXT NOT NULL, balance_after INTEGER NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS rounds(
      user_id INTEGER PRIMARY KEY REFERENCES users(id), bet INTEGER NOT NULL, pct INTEGER NOT NULL,
      state TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS games(
      id TEXT PRIMARY KEY, enabled INTEGER NOT NULL DEFAULT 1, min_bet INTEGER NOT NULL DEFAULT 10,
      max_bet INTEGER NOT NULL DEFAULT 500, payout_pct INTEGER NOT NULL DEFAULT 100);
    CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS audit(
      id INTEGER PRIMARY KEY, admin TEXT NOT NULL, action TEXT NOT NULL, detail TEXT NOT NULL, created_at INTEGER NOT NULL);
  `);
  const g = db.prepare('INSERT OR IGNORE INTO games(id) VALUES(?)');
  for (const id of ['slots', 'roulette', 'dice', 'coin', 'wheel', 'memory']) g.run(id);
  const s = db.prepare('INSERT OR IGNORE INTO settings VALUES(?,?)');
  for (const [k, v] of Object.entries({ start_credits: '1000', daily_bonus: '250', registration_open: '1', announcement: '' })) s.run(k, v);
  return db;
}
module.exports = { openDb };
