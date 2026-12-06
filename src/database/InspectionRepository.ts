import type {InspectionResult, ValidationStatus} from '../types/market.ts';
import {getDatabase} from './Database.ts';

interface InspectionRow {
  id: number;
  price_id: number | null;
  batch_key: string | null;
  overall_status: ValidationStatus;
  confidence: number;
  summary: string;
  checks_json: string;
  anomalies_json: string;
  recommendations_json: string;
  model_name: string;
  checked_at: string;
}

function mapRow(row: InspectionRow): InspectionResult {
  return {
    id: row.id,
    price_id: row.price_id,
    overall_status: row.overall_status,
    confidence: row.confidence,
    summary: row.summary,
    checks: JSON.parse(row.checks_json),
    anomalies: JSON.parse(row.anomalies_json),
    recommendations: JSON.parse(row.recommendations_json),
    model_name: row.model_name,
    checked_at: row.checked_at,
  };
}

export const InspectionRepository = {
  save(result: InspectionResult, batchKey?: string | null): InspectionResult {
    const db = getDatabase();
    const info = db
      .prepare(
        `INSERT INTO inspections (
          price_id, batch_key, overall_status, confidence, summary,
          checks_json, anomalies_json, recommendations_json, model_name, checked_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        result.price_id,
        batchKey ?? null,
        result.overall_status,
        result.confidence,
        result.summary,
        JSON.stringify(result.checks),
        JSON.stringify(result.anomalies),
        JSON.stringify(result.recommendations),
        result.model_name,
        result.checked_at
      );

    return {
      ...result,
      id: Number(info.lastInsertRowid),
    };
  },

  findByBatchKey(batchKey: string): InspectionResult | null {
    const db = getDatabase();
    const row = db
      .prepare('SELECT * FROM inspections WHERE batch_key = ? ORDER BY id DESC LIMIT 1')
      .get(batchKey) as InspectionRow | undefined;
    return row ? mapRow(row) : null;
  },

  getLatest(): InspectionResult | null {
    const db = getDatabase();
    const row = db
      .prepare('SELECT * FROM inspections ORDER BY checked_at DESC, id DESC LIMIT 1')
      .get() as InspectionRow | undefined;
    return row ? mapRow(row) : null;
  },

  getHistory(limit = 30): InspectionResult[] {
    const db = getDatabase();
    const rows = db
      .prepare('SELECT * FROM inspections ORDER BY checked_at DESC, id DESC LIMIT ?')
      .all(limit) as unknown as InspectionRow[];
    return rows.map(mapRow);
  },

  countToday(): number {
    const db = getDatabase();
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const row = db
      .prepare('SELECT COUNT(*) as cnt FROM inspections WHERE checked_at LIKE ?')
      .get(`${todayPrefix}%`) as {cnt: number} | undefined;
    return row?.cnt ?? 0;
  },

  countGeminiToday(): number {
    const db = getDatabase();
    const todayPrefix = new Date().toISOString().slice(0, 10);
    const row = db
      .prepare(
        "SELECT COUNT(*) as cnt FROM inspections WHERE checked_at LIKE ? AND model_name LIKE 'gemini%'"
      )
      .get(`${todayPrefix}%`) as {cnt: number} | undefined;
    return row?.cnt ?? 0;
  },
};
