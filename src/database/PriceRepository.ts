import crypto from 'node:crypto';
import type {AssetType, HistoryPoint, InspectionStatus, PriceRecord, ValidationStatus} from '../types/market.ts';
import {getDatabase} from './Database.ts';

export interface InsertPriceInput {
  asset_type: AssetType;
  buy_price: number | null;
  sell_price: number | null;
  reference_price: number;
  currency: string;
  unit: string;
  source: string;
  source_timestamp: string;
  received_at: string;
  validation_status: ValidationStatus;
  inspection_status: InspectionStatus;
  change_pct: number | null;
  spread_pct: number | null;
  sources_count: number | null;
  method: string | null;
  validation_notes: string | null;
  is_stale: boolean;
}

export function buildFingerprint(input: {
  asset_type: string;
  source: string;
  source_timestamp: string;
  reference_price: number;
  buy_price: number | null;
  sell_price: number | null;
}): string {
  const raw = `${input.asset_type}|${input.source}|${input.source_timestamp}|${input.reference_price}|${input.buy_price ?? ''}|${input.sell_price ?? ''}`;
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export const PriceRepository = {
  insertIfNotDuplicate(input: InsertPriceInput): {inserted: boolean; record: PriceRecord | null} {
    const db = getDatabase();
    const fingerprint = buildFingerprint(input);

    const existing = db
      .prepare('SELECT * FROM prices WHERE fingerprint = ?')
      .get(fingerprint) as PriceRecord | undefined;

    if (existing) {
      return {inserted: false, record: existing};
    }

    const stmt = db.prepare(`
      INSERT INTO prices (
        asset_type, buy_price, sell_price, reference_price,
        currency, unit, source, source_timestamp, received_at,
        validation_status, inspection_status, change_pct, spread_pct,
        sources_count, method, validation_notes, is_stale, fingerprint
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const info = stmt.run(
      input.asset_type,
      input.buy_price,
      input.sell_price,
      input.reference_price,
      input.currency,
      input.unit,
      input.source,
      input.source_timestamp,
      input.received_at,
      input.validation_status,
      input.inspection_status,
      input.change_pct,
      input.spread_pct,
      input.sources_count,
      input.method,
      input.validation_notes,
      input.is_stale ? 1 : 0,
      fingerprint
    );

    const created = db
      .prepare('SELECT * FROM prices WHERE id = ?')
      .get(Number(info.lastInsertRowid)) as PriceRecord | undefined;

    return {inserted: true, record: created ?? null};
  },

  updateInspectionStatus(priceId: number, status: InspectionStatus): void {
    const db = getDatabase();
    db.prepare('UPDATE prices SET inspection_status = ? WHERE id = ?').run(status, priceId);
  },

  updateValidationAndInspection(
    priceId: number,
    validationStatus: ValidationStatus,
    inspectionStatus: InspectionStatus,
    notes?: string | null
  ): void {
    const db = getDatabase();
    db.prepare(
      'UPDATE prices SET validation_status = ?, inspection_status = ?, validation_notes = COALESCE(?, validation_notes) WHERE id = ?'
    ).run(validationStatus, inspectionStatus, notes ?? null, priceId);
  },

  getLatestApprovedByAsset(assetType: AssetType): PriceRecord | null {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT * FROM prices
         WHERE asset_type = ? AND validation_status = 'APPROVED'
         ORDER BY source_timestamp DESC, id DESC LIMIT 1`
      )
      .get(assetType) as PriceRecord | undefined;
    return row ?? null;
  },

  getLatestApprovedByAssetAndSource(assetType: AssetType, source: string): PriceRecord | null {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT * FROM prices
         WHERE asset_type = ? AND source = ? AND validation_status = 'APPROVED'
         ORDER BY source_timestamp DESC, id DESC LIMIT 1`
      )
      .get(assetType, source) as PriceRecord | undefined;
    return row ?? null;
  },

  getPreviousApprovedByAsset(assetType: AssetType, excludeId?: number): PriceRecord | null {
    const db = getDatabase();
    const row = excludeId
      ? (db
          .prepare(
            `SELECT * FROM prices
             WHERE asset_type = ? AND validation_status = 'APPROVED' AND id != ?
             ORDER BY source_timestamp DESC, id DESC LIMIT 1`
          )
          .get(assetType, excludeId) as PriceRecord | undefined)
      : (db
          .prepare(
            `SELECT * FROM prices
             WHERE asset_type = ? AND validation_status = 'APPROVED'
             ORDER BY source_timestamp DESC, id DESC LIMIT 1 OFFSET 1`
          )
          .get(assetType) as PriceRecord | undefined);
    return row ?? null;
  },

  getLatestAnyByAsset(assetType: AssetType): PriceRecord | null {
    const db = getDatabase();
    const row = db
      .prepare(
        `SELECT * FROM prices
         WHERE asset_type = ?
         ORDER BY received_at DESC, id DESC LIMIT 1`
      )
      .get(assetType) as PriceRecord | undefined;
    return row ?? null;
  },

  getApprovedHistory(assetType: AssetType, fromIso: string, toIso: string): PriceRecord[] {
    const db = getDatabase();
    return db
      .prepare(
        `SELECT * FROM prices
         WHERE asset_type = ? AND validation_status = 'APPROVED'
           AND source_timestamp >= ? AND source_timestamp <= ?
         ORDER BY source_timestamp ASC, id ASC`
      )
      .all(assetType, fromIso, toIso) as unknown as PriceRecord[];
  },

  getRecordsByStatus(status: ValidationStatus, limit = 50): PriceRecord[] {
    const db = getDatabase();
    return db
      .prepare(
        `SELECT * FROM prices
         WHERE validation_status = ?
         ORDER BY received_at DESC, id DESC LIMIT ?`
      )
      .all(status, limit) as unknown as PriceRecord[];
  },

  getRecentRecords(limit = 50): PriceRecord[] {
    const db = getDatabase();
    return db
      .prepare('SELECT * FROM prices ORDER BY received_at DESC, id DESC LIMIT ?')
      .all(limit) as unknown as PriceRecord[];
  },

  getCountsByValidationStatus(): {approved: number; review: number; rejected: number} {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT validation_status, COUNT(*) as cnt FROM prices GROUP BY validation_status`
      )
      .all() as Array<{validation_status: ValidationStatus; cnt: number}>;

    const counts = {approved: 0, review: 0, rejected: 0};
    for (const row of rows) {
      if (row.validation_status === 'APPROVED') counts.approved = row.cnt;
      if (row.validation_status === 'REVIEW') counts.review = row.cnt;
      if (row.validation_status === 'REJECTED') counts.rejected = row.cnt;
    }
    return counts;
  },

  upsertDailyHistoryPoints(
    assetType: AssetType,
    points: Array<{dateUtc: string; price: number}>,
    unit: string,
    source: string
  ): void {
    const db = getDatabase();
    const now = new Date().toISOString();
    const stmt = db.prepare(`
      INSERT INTO historical_daily (asset_type, date_utc, price, unit, source, fetched_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(asset_type, date_utc, source)
      DO UPDATE SET price = excluded.price, fetched_at = excluded.fetched_at
    `);

    db.exec('BEGIN');
    try {
      for (const pt of points) {
        if (Number.isFinite(pt.price) && pt.price > 0 && /^\d{4}-\d{2}-\d{2}$/.test(pt.dateUtc)) {
          stmt.run(assetType, pt.dateUtc, pt.price, unit, source, now);
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  },

  getDailyHistoryPoints(assetType: AssetType, fromDate: string, toDate: string): HistoryPoint[] {
    const db = getDatabase();
    const rows = db
      .prepare(
        `SELECT date_utc, price FROM historical_daily
         WHERE asset_type = ? AND date_utc >= ? AND date_utc <= ?
         ORDER BY date_utc ASC`
      )
      .all(assetType, fromDate, toDate) as Array<{date_utc: string; price: number}>;

    return rows.map((r) => ({
      timestamp: `${r.date_utc}T12:00:00.000Z`,
      price: r.price,
      buyPrice: null,
      sellPrice: null,
      sourceType: 'provider_history',
      validationStatus: 'APPROVED',
    }));
  },
};
