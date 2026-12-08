import type {SystemLogEntry} from '../types/market.ts';
import {getDatabase} from './Database.ts';

const DEFAULT_SETTINGS: Record<string, string> = {
  refresh_interval_seconds: '20',
  secondary_interval_seconds: '1800',
  auxiliary_interval_seconds: '20',
  inspection_interval_seconds: '300',
  gemini_enabled: 'true',
  gemini_model: process.env.GEMINI_MODEL || 'gemini-4-hydrogen',
  gemini_daily_limit: '350',
  secondary_provider_url: process.env.SECONDARY_PRICE_API_URL || '',
  buy_sell_enabled: 'true',
  margin_method: 'fixed',
  gold_18k_buy_margin: '50000',
  gold_18k_sell_margin: '50000',
  gold_mesghal_buy_margin: '200000',
  gold_mesghal_sell_margin: '200000',
  primary_provider: 'talasanj',
  fallback_provider: 'ezrate',
  provider_talasanj_enabled: 'true',
  provider_ezrate_enabled: 'true',
  provider_nerkhara_enabled: 'true',
};

export const SystemRepository = {
  log(service: string, level: 'INFO' | 'WARN' | 'ERROR', message: string): void {
    const db = getDatabase();
    const now = new Date().toISOString();
    db.prepare(
      'INSERT INTO system_logs (service, level, message, created_at) VALUES (?, ?, ?, ?)'
    ).run(service, level, message.slice(0, 1000), now);
  },

  getLogs(limit = 50, level?: 'INFO' | 'WARN' | 'ERROR'): SystemLogEntry[] {
    const db = getDatabase();
    if (level) {
      return db
        .prepare('SELECT * FROM system_logs WHERE level = ? ORDER BY id DESC LIMIT ?')
        .all(level, limit) as unknown as SystemLogEntry[];
    }
    return db
      .prepare('SELECT * FROM system_logs ORDER BY id DESC LIMIT ?')
      .all(limit) as unknown as SystemLogEntry[];
  },

  getSetting(key: string): string {
    const db = getDatabase();
    const row = db
      .prepare('SELECT setting_value FROM settings WHERE setting_key = ?')
      .get(key) as {setting_value: string} | undefined;
    if (row) return row.setting_value;
    return DEFAULT_SETTINGS[key] ?? '';
  },

  getAllSettings(): Record<string, string> {
    const db = getDatabase();
    const rows = db
      .prepare('SELECT setting_key, setting_value FROM settings')
      .all() as Array<{setting_key: string; setting_value: string}>;

    const merged = {...DEFAULT_SETTINGS};
    for (const row of rows) {
      merged[row.setting_key] = row.setting_value;
    }
    return merged;
  },

  setSetting(key: string, value: string): void {
    const db = getDatabase();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO settings (setting_key, setting_value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(setting_key)
       DO UPDATE SET setting_value = excluded.setting_value, updated_at = excluded.updated_at`
    ).run(key, value, now);
  },

  getAdminCredential(): {password_hash: string; salt: string} | null {
    const db = getDatabase();
    const row = db
      .prepare('SELECT password_hash, salt FROM admin_credentials WHERE id = 1')
      .get() as {password_hash: string; salt: string} | undefined;
    return row ?? null;
  },

  setAdminCredentialOnce(passwordHash: string, salt: string): boolean {
    const db = getDatabase();
    const existing = this.getAdminCredential();
    if (existing) return false;
    db.prepare(
      'INSERT INTO admin_credentials (id, password_hash, salt, created_at) VALUES (1, ?, ?, ?)'
    ).run(passwordHash, salt, new Date().toISOString());
    return true;
  },
};
