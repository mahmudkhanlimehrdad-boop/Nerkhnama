import {ThinkingLevel} from '@google/genai';
import crypto from 'node:crypto';
import {InspectionRepository} from '../database/InspectionRepository.ts';
import {PriceRepository} from '../database/PriceRepository.ts';
import {SystemRepository} from '../database/SystemRepository.ts';
import type {InspectionResult, PriceRecord} from '../types/market.ts';
import {AuxiliaryAiClient} from './AuxiliaryAiClient.ts';
import {GeminiClientManager} from './GeminiClient.ts';
import {
  AUXILIARY_INSPECTOR_SYSTEM_INSTRUCTION,
  buildInspectorPrompt,
  INSPECTOR_SYSTEM_INSTRUCTION,
} from './GeminiPrompt.ts';
import {
  GEMINI_INSPECTION_RESPONSE_SCHEMA,
  validateInspectionPayload,
} from './GeminiSchema.ts';

let activeInspectionPromise: Promise<InspectionResult | null> | null = null;

function buildBatchKey(records: PriceRecord[]): string {
  const raw = records
    .map((r) => `${r.id}:${r.asset_type}:${r.reference_price}:${r.source_timestamp}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export interface InspectorFeedTelemetry {
  trigger: string;
  lastSuccessfulFetchAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  insertedCount?: number;
  skippedDuplicateCount?: number;
}

export const GeminiInspector = {
  async inspectRecords(
    records: PriceRecord[],
    options: {
      force?: boolean;
      secondaryQuotes?: unknown[];
      feedTelemetry?: InspectorFeedTelemetry;
    } = {}
  ): Promise<{result: InspectionResult | null; skippedReason?: string; error?: string}> {
    if (records.length === 0) {
      return {result: null, skippedReason: 'NO_RECORDS'};
    }

    if (!GeminiClientManager.isEnabled()) {
      return {result: null, skippedReason: 'GEMINI_DISABLED'};
    }

    const geminiKeyReady = GeminiClientManager.isKeyConfigured();
    const auxiliaryKeyReady = AuxiliaryAiClient.isKeyConfigured();

    if (!geminiKeyReady && !auxiliaryKeyReady) {
      return {result: null, skippedReason: 'GEMINI_KEY_MISSING'};
    }

    const batchKey = buildBatchKey(records);
    if (!options.force) {
      const existing = InspectionRepository.findByBatchKey(batchKey);
      if (existing) {
        return {result: existing, skippedReason: 'ALREADY_INSPECTED'};
      }
    }

    const dailyLimit = GeminiClientManager.getDailyLimit();
    const geminiDailyUsed = InspectionRepository.countGeminiToday();
    const geminiDailyLimitReached = geminiDailyUsed >= dailyLimit;

    if (geminiDailyLimitReached && !auxiliaryKeyReady) {
      SystemRepository.log(
        'gemini',
        'WARN',
        `سقف روزانه بازرسی هوش مصنوعی (${dailyLimit}) تکمیل شده است.`
      );
      return {result: null, skippedReason: 'DAILY_LIMIT_REACHED'};
    }

    // Deduplicate concurrent inspection requests
    if (activeInspectionPromise) {
      const shared = await activeInspectionPromise;
      return {result: shared};
    }

    const run = async (): Promise<InspectionResult | null> => {
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();
      const currentIds = new Set(records.map((r) => r.id));
      const geminiModelName = GeminiClientManager.getConfiguredModel();
      const recentHistory = [
        ...PriceRepository.getApprovedHistory(
          'gold_18k',
          new Date(nowMs - 48 * 3600 * 1000).toISOString(),
          nowIso
        )
          .filter((h) => !currentIds.has(h.id))
          .slice(-5),
        ...PriceRepository.getApprovedHistory(
          'gold_mesghal',
          new Date(nowMs - 48 * 3600 * 1000).toISOString(),
          nowIso
        )
          .filter((h) => !currentIds.has(h.id))
          .slice(-5),
        ...PriceRepository.getApprovedHistory(
          'xau',
          new Date(nowMs - 48 * 3600 * 1000).toISOString(),
          nowIso
        )
          .filter((h) => !currentIds.has(h.id))
          .slice(-5),
      ];

      const prompt = buildInspectorPrompt({
        currentQuotes: records.map((r) => {
          const tsMs = Date.parse(r.source_timestamp);
          const ageMinutes = Number.isNaN(tsMs) ? null : Math.max(0, Math.round((nowMs - tsMs) / 60000));
          return {
            id: r.id,
            asset_type: r.asset_type,
            source: r.source,
            buy_price: r.buy_price,
            sell_price: r.sell_price,
            reference_price: r.reference_price,
            currency: r.currency,
            unit: r.unit,
            source_timestamp: r.source_timestamp,
            received_at: r.received_at,
            age_minutes: ageMinutes,
            change_pct: r.change_pct,
            spread_pct: r.spread_pct,
            is_stale: Boolean(r.is_stale),
          };
        }),
        deterministicNotes: records.map((r) => ({
          asset_type: r.asset_type,
          validation_status: r.validation_status,
          validation_notes: r.validation_notes,
        })),
        recentHistory: recentHistory.map((h) => ({
          asset_type: h.asset_type,
          reference_price: h.reference_price,
          currency: h.currency,
          source_timestamp: h.source_timestamp,
        })),
        secondaryQuotes: options.secondaryQuotes ?? [],
        feedTelemetry: options.feedTelemetry,
        nowIso,
      });

      const runWithAuxiliary = async (reason: string): Promise<InspectionResult> => {
        SystemRepository.log(
          'auxiliary_ai',
          'WARN',
          `ارجاع بازرسی هوشمند به ایجینت کمکی (${AuxiliaryAiClient.getModelName()}) به دلیل: ${reason}`
        );

        const auxRes = await AuxiliaryAiClient.generateJson({
          systemInstruction: AUXILIARY_INSPECTOR_SYSTEM_INSTRUCTION,
          userPrompt: prompt,
          timeoutMs: 45000,
        });

        const validated = validateInspectionPayload(
          auxRes.parsed,
          auxRes.modelName,
          records[0]?.id ?? null
        );
        if (!validated) {
          throw new Error('AUXILIARY_SCHEMA_VALIDATION_FAILED');
        }

        const saved = InspectionRepository.save(validated, batchKey);

        for (const rec of records) {
          const check = validated.checks.find((c) => c.price_type === rec.asset_type);
          const insStatus = check?.status ?? validated.overall_status;
          PriceRepository.updateInspectionStatus(rec.id, insStatus);
        }

        SystemRepository.log(
          'auxiliary_ai',
          'INFO',
          `بازرسی هوشمند با ایجینت کمکی (${auxRes.modelName}) انجام شد: ${validated.overall_status} (اطمینان: ${validated.confidence}٪)`
        );
        return saved;
      };

      const ai = geminiKeyReady && !geminiDailyLimitReached ? GeminiClientManager.getClient() : null;

      if (!ai) {
        if (!auxiliaryKeyReady) return null;
        const reason = !geminiKeyReady
          ? 'تنظیم نشدن کلید Gemini'
          : `تکمیل سهمیه روزانه Gemini (${geminiDailyUsed}/${dailyLimit})`;
        GeminiClientManager.lastError = reason;
        return runWithAuxiliary(reason);
      }

      try {
        const response = await ai.models.generateContent({
          model: geminiModelName,
          contents: prompt,
          config: {
            abortSignal: AbortSignal.timeout(45000),
            systemInstruction: INSPECTOR_SYSTEM_INSTRUCTION,
            responseMimeType: 'application/json',
            responseSchema: GEMINI_INSPECTION_RESPONSE_SCHEMA,
            thinkingConfig: {thinkingLevel: ThinkingLevel.LOW},
          },
        });

        const rawText = (response.text ?? '').trim();
        if (!rawText) {
          throw new Error('EMPTY_GEMINI_RESPONSE');
        }

        let parsedJson: unknown;
        try {
          parsedJson = JSON.parse(rawText);
        } catch {
          throw new Error('MALFORMED_GEMINI_JSON');
        }

        const validated = validateInspectionPayload(
          parsedJson,
          geminiModelName,
          records[0]?.id ?? null
        );
        if (!validated) {
          throw new Error('GEMINI_SCHEMA_VALIDATION_FAILED');
        }

        const saved = InspectionRepository.save(validated, batchKey);

        // Record inspection_status per asset check WITHOUT ever modifying numeric price values
        for (const rec of records) {
          const check = validated.checks.find((c) => c.price_type === rec.asset_type);
          const insStatus = check?.status ?? validated.overall_status;
          PriceRepository.updateInspectionStatus(rec.id, insStatus);
        }

        GeminiClientManager.lastError = null;
        SystemRepository.log(
          'gemini',
          'INFO',
          `بازرسی هوشمند با مدل ${geminiModelName} انجام شد: ${validated.overall_status} (اطمینان: ${validated.confidence}٪)`
        );
        return saved;
      } catch (geminiErr) {
        const geminiMsg =
          geminiErr instanceof Error ? geminiErr.message : 'GEMINI_INSPECTION_FAILED';
        GeminiClientManager.lastError = geminiMsg;
        SystemRepository.log('gemini', 'WARN', `خطای بازرسی Gemini: ${geminiMsg}`);

        if (auxiliaryKeyReady && AuxiliaryAiClient.isGeminiLimitOrUnavailableError(geminiErr)) {
          return runWithAuxiliary(`محدودیت یا در دسترس نبودن Gemini (${geminiMsg})`);
        }
        throw geminiErr;
      }
    };

    try {
      activeInspectionPromise = run();
      const result = await activeInspectionPromise;
      return {result};
    } catch (err) {
      const message = err instanceof Error ? err.message : 'GEMINI_INSPECTION_FAILED';
      SystemRepository.log('gemini', 'ERROR', `خطای بازرسی هوشمند: ${message}`);
      return {result: null, error: message};
    } finally {
      activeInspectionPromise = null;
    }
  },
};
