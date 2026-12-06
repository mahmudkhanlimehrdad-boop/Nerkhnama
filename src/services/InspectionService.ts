import {AuxiliaryAiClient} from '../ai/AuxiliaryAiClient.ts';
import {GeminiClientManager} from '../ai/GeminiClient.ts';
import {GeminiInspector, type InspectorFeedTelemetry} from '../ai/GeminiInspector.ts';
import {InspectionRepository} from '../database/InspectionRepository.ts';
import {PriceRepository} from '../database/PriceRepository.ts';
import {SystemRepository} from '../database/SystemRepository.ts';
import type {AssetType, InspectionResult, PriceRecord} from '../types/market.ts';

export type ScheduledRefreshCallback = () => Promise<{
  lastSuccessfulFetchAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  insertedCount?: number;
  skippedDuplicateCount?: number;
  auxiliaryQuotes?: unknown[];
}>;

let inspectionTimer: NodeJS.Timeout | null = null;
let registeredRefreshCallback: ScheduledRefreshCallback | null = null;
let isScheduledCycleRunning = false;

export const InspectionService = {
  getInspectionIntervalSeconds(): number {
    const raw = Number.parseInt(SystemRepository.getSetting('inspection_interval_seconds'), 10);
    if (Number.isFinite(raw) && raw >= 60 && raw <= 3600) {
      return raw;
    }
    return 300; // Default: every 5 minutes
  },

  startScheduler(refreshCallback?: ScheduledRefreshCallback): void {
    if (refreshCallback) {
      registeredRefreshCallback = refreshCallback;
    }
    this.stopScheduler();
    const intervalSec = this.getInspectionIntervalSeconds();
    inspectionTimer = setInterval(() => {
      void this.runScheduledInspection();
    }, intervalSec * 1000);
    SystemRepository.log(
      'ai_scheduler',
      'INFO',
      `زمان‌بندی بازرسی هوشمند برای پایش بروزرسانی داده‌های API هر ${intervalSec} ثانیه (${Math.round(intervalSec / 60)} دقیقه) فعال شد.`
    );
  },

  stopScheduler(): void {
    if (inspectionTimer) {
      clearInterval(inspectionTimer);
      inspectionTimer = null;
    }
  },

  restartScheduler(): void {
    this.startScheduler();
  },

  async runScheduledInspection(): Promise<void> {
    if (isScheduledCycleRunning) return;
    isScheduledCycleRunning = true;
    try {
      let feedTelemetry: InspectorFeedTelemetry | undefined;
      let auxiliaryQuotes: unknown[] = [];

      if (registeredRefreshCallback) {
        const fetchInfo = await registeredRefreshCallback();
        feedTelemetry = {
          trigger: 'scheduled_5m_freshness_check',
          lastSuccessfulFetchAt: fetchInfo.lastSuccessfulFetchAt,
          lastAttemptAt: fetchInfo.lastAttemptAt,
          lastError: fetchInfo.lastError,
          insertedCount: fetchInfo.insertedCount,
          skippedDuplicateCount: fetchInfo.skippedDuplicateCount,
        };
        if (Array.isArray(fetchInfo.auxiliaryQuotes)) {
          auxiliaryQuotes = fetchInfo.auxiliaryQuotes;
        }
      }

      const outcome = await this.inspectLatest(true, feedTelemetry, auxiliaryQuotes);
      if (outcome.result) {
        SystemRepository.log(
          'ai_scheduler',
          'INFO',
          `بازرسی دوره‌ای انجام شد: وضعیت ${outcome.result.overall_status} (اطمینان ${outcome.result.confidence}٪) — ${outcome.result.summary}`
        );
      } else if (outcome.error) {
        SystemRepository.log('ai_scheduler', 'WARN', `بازرسی دوره‌ای با خطا مواجه شد: ${outcome.error}`);
      } else if (outcome.skippedReason) {
        SystemRepository.log('ai_scheduler', 'WARN', `بازرسی دوره‌ای رد شد: ${outcome.skippedReason}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'SCHEDULED_INSPECTION_ERROR';
      SystemRepository.log('ai_scheduler', 'ERROR', `خطای غیرمنتظره در بازرسی دوره‌ای: ${msg}`);
    } finally {
      isScheduledCycleRunning = false;
    }
  },

  async inspectBatch(
    records: PriceRecord[],
    options: {
      force?: boolean;
      secondaryQuotes?: unknown[];
      feedTelemetry?: InspectorFeedTelemetry;
    } = {}
  ): Promise<{result: InspectionResult | null; skippedReason?: string; error?: string}> {
    return GeminiInspector.inspectRecords(records, options);
  },

  async inspectLatest(
    force = false,
    feedTelemetry?: InspectorFeedTelemetry,
    secondaryQuotes: unknown[] = []
  ) {
    const assets: AssetType[] = ['gold_18k', 'gold_mesghal', 'xau'];
    const latestRecords: PriceRecord[] = [];
    for (const asset of assets) {
      const rec = PriceRepository.getLatestAnyByAsset(asset);
      if (rec && rec.validation_status !== 'REJECTED') {
        latestRecords.push(rec);
      }
    }

    if (latestRecords.length === 0) {
      return {
        result: null,
        error: 'هیچ رکورد قیمتی معتبری برای بازرسی در پایگاه داده موجود نیست.',
      };
    }

    return GeminiInspector.inspectRecords(latestRecords, {force, feedTelemetry, secondaryQuotes});
  },

  getStatus() {
    const latest = InspectionRepository.getLatest();
    const counts = PriceRepository.getCountsByValidationStatus();
    const dailyLimit = GeminiClientManager.getDailyLimit();
    const dailyUsed = InspectionRepository.countGeminiToday();

    return {
      enabled: GeminiClientManager.isEnabled(),
      keyConfigured: GeminiClientManager.isKeyConfigured(),
      modelName: GeminiClientManager.getConfiguredModel(),
      allowedModels: GeminiClientManager.getAllowedModels(),
      modelVerified: GeminiClientManager.modelVerified,
      dailyLimit,
      dailyUsed,
      inspectionIntervalSeconds: this.getInspectionIntervalSeconds(),
      lastInspectionAt: latest?.checked_at ?? null,
      lastError: GeminiClientManager.lastError,
      auxiliaryConfigured: AuxiliaryAiClient.isKeyConfigured(),
      auxiliaryModelName: AuxiliaryAiClient.getModelName(),
      auxiliaryLastUsedAt: AuxiliaryAiClient.lastUsedAt,
      auxiliaryLastError: AuxiliaryAiClient.lastError,
      latestInspection: latest,
      recordCounts: counts,
    };
  },

  getHistory(limit = 30): InspectionResult[] {
    return InspectionRepository.getHistory(limit);
  },
};
