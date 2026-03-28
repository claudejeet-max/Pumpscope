// src/db/store.js — SQLite storage (zero config, no external DB needed)
const Database = require('better-sqlite3');
const path = require('path');
const log = require('../utils/logger');

const DB_PATH = path.join(process.cwd(), 'data', 'pumpscope.db');

class Store {
  constructor() {
    const fs = require('fs');
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
    this.db = new Database(DB_PATH);
    this.db.pragma('journal_mode = WAL');
    this._migrate();
  }

  _migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        telegram_id TEXT PRIMARY KEY,
        username TEXT,
        tier TEXT DEFAULT 'free',
        joined_at TEXT DEFAULT (datetime('now')),
        alerts_received INTEGER DEFAULT 0,
        stripe_customer_id TEXT
      );
      CREATE TABLE IF NOT EXISTS gems (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        mint TEXT NOT NULL,
        symbol TEXT,
        score INTEGER,
        tier TEXT,
        risk INTEGER,
        liq_sol REAL,
        mcap_usd REAL,
        source TEXT,
        alerted_at TEXT DEFAULT (datetime('now'))
      );
      CREATE INDEX IF NOT EXISTS idx_gems_mint ON gems(mint);
      CREATE INDEX IF NOT EXISTS idx_gems_score ON gems(score);
    `);
    log.info('Database ready');
  }

  // ── Users ──
  getUser(telegramId) {
    return this.db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(String(telegramId));
  }

  createUser(telegramId, username) {
    this.db.prepare(
      'INSERT OR IGNORE INTO users (telegram_id, username) VALUES (?, ?)'
    ).run(String(telegramId), username || '');
    return this.getUser(telegramId);
  }

  upgradeUser(telegramId, tier = 'premium') {
    this.db.prepare('UPDATE users SET tier = ? WHERE telegram_id = ?').run(tier, String(telegramId));
  }

  incrementAlerts(telegramId) {
    this.db.prepare('UPDATE users SET alerts_received = alerts_received + 1 WHERE telegram_id = ?').run(String(telegramId));
  }

  isPremium(telegramId) {
    const user = this.getUser(telegramId);
    return user?.tier === 'premium';
  }

  getUserCount() {
    return this.db.prepare('SELECT COUNT(*) as count FROM users').get().count;
  }

  getPremiumCount() {
    return this.db.prepare("SELECT COUNT(*) as count FROM users WHERE tier = 'premium'").get().count;
  }

  // ── Gems ──
  saveGem(gem) {
    this.db.prepare(
      'INSERT INTO gems (mint, symbol, score, tier, risk, liq_sol, mcap_usd, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(gem.mint, gem.symbol, gem.scores?.total || 0, gem.tier, gem.risk, gem.market?.liquiditySol, gem.market?.marketCapUsd, gem.source);
  }

  getRecentGems(limit = 20) {
    return this.db.prepare('SELECT * FROM gems ORDER BY id DESC LIMIT ?').all(limit);
  }

  getTodayGemCount() {
    return this.db.prepare("SELECT COUNT(*) as count FROM gems WHERE alerted_at >= datetime('now', '-1 day')").get().count;
  }

  getStats() {
    return {
      users: this.getUserCount(),
      premium: this.getPremiumCount(),
      gemsToday: this.getTodayGemCount(),
      gemsTotal: this.db.prepare('SELECT COUNT(*) as count FROM gems').get().count,
    };
  }
}

module.exports = new Store();
