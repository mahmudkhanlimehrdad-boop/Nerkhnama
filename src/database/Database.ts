import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

let dbInstance: DatabaseSync | null = null;

export function getDatabase(): DatabaseSync {
  if (dbInstance) {
    return dbInstance;
  }

  const dataDir = path.resolve(process.cwd(), 'data');
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, {recursive: true});
  }

  const dbPath = path.join(dataDir, 'nerkhnama.db');
  const db = new DatabaseSync(dbPath);

  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS prices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asset_type TEXT NOT NULL,
      buy_price REAL,
      sell_price REAL,
      reference_price REAL NOT NULL,
      currency TEXT NOT NULL,
      unit TEXT NOT NULL,
      source TEXT NOT NULL,
      source_timestamp TEXT NOT NULL,
      received_at TEXT NOT NULL,
      validation_status TEXT NOT NULL,
      inspection_status TEXT NOT NULL DEFAULT 'PENDING',
      change_pct REAL,
      spread_pct REAL,
      sources_count INTEGER,
      method TEXT,
      validation_notes TEXT,
      is_stale INTEGER NOT NULL DEFAULT 0,
      fingerprint TEXT UNIQUE NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_prices_asset_status_time
      ON prices(asset_type, validation_status, received_at DESC);

    CREATE INDEX IF NOT EXISTS idx_prices_source_ts
      ON prices(asset_type, source_timestamp DESC);

    CREATE TABLE IF NOT EXISTS inspections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      price_id INTEGER,
      batch_key TEXT,
      overall_status TEXT NOT NULL,
      confidence INTEGER NOT NULL,
      summary TEXT NOT NULL,
      checks_json TEXT NOT NULL,
      anomalies_json TEXT NOT NULL,
      recommendations_json TEXT NOT NULL,
      model_name TEXT NOT NULL,
      checked_at TEXT NOT NULL,
      FOREIGN KEY (price_id) REFERENCES prices(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_inspections_checked_at
      ON inspections(checked_at DESC);

    CREATE TABLE IF NOT EXISTS system_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      service TEXT NOT NULL,
      level TEXT NOT NULL,
      message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_system_logs_created_at
      ON system_logs(created_at DESC);

    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      setting_key TEXT UNIQUE NOT NULL,
      setting_value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS historical_daily (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      asset_type TEXT NOT NULL,
      date_utc TEXT NOT NULL,
      price REAL NOT NULL,
      unit TEXT NOT NULL,
      source TEXT NOT NULL,
      fetched_at TEXT NOT NULL,
      UNIQUE(asset_type, date_utc, source)
    );

    CREATE INDEX IF NOT EXISTS idx_historical_daily_asset_date
      ON historical_daily(asset_type, date_utc ASC);

    CREATE TABLE IF NOT EXISTS admin_credentials (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      password_hash TEXT NOT NULL,
      salt TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  dbInstance = db;
  return db;
}

export function closeDatabase(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}
