import {PriceRepository} from '../database/PriceRepository.ts';
import {SystemRepository} from '../database/SystemRepository.ts';
import {NerkhAraProvider} from '../providers/NerkhAraProvider.ts';
import {SecondaryProvider} from '../providers/SecondaryProvider.ts';
import {TalasanjProvider} from '../providers/TalasanjProvider.ts';
import type {
  AndroidWidgetPayload,
  AssetType,
  PriceRecord,
  PublicAssetPrice,
  RawProviderQuote,
} from '../types/market.ts';
import {InspectionService} from './InspectionService.ts';
import {ValidationService} from './ValidationService.ts';

const ASSET_META: Record<AssetType, {titleFa: string; subtitleFa: string; unitFa: string}> = {
  gold_18k: {
    titleFa: 'طلای ۱۸ عیار',
    subtitleFa: 'هر گرم طلای عیار ۷۵۰',
    unitFa: 'تومان',
  },
  gold_mesghal: {
    titleFa: 'مظنه آب‌شده',
    subtitleFa: 'یک مثقال عیار ۱۷ (۷۰۵)',
    unitFa: 'تومان',
  },
  xau: {
    titleFa: 'انس جهانی طلا',
    subtitleFa: 'نرخ جهانی XAU/USD (اونس تروا)',
    unitFa: 'دلار آمریکا',
  },
};

const TARGET_ASSETS: AssetType[] = ['gold_18k', 'gold_mesghal', 'xau'];
const STALE_THRESHOLD_MS = 10 * 60 * 1000; // 10 minutes
const MANUAL_COOLDOWN_MS = 10 * 1000; // 10 seconds cooldown against excessive manual clicks
const AUTO_AI_SCHEDULER_COOLDOWN_MS = 5 * 60 * 1000; // Prevent 20s price ticks from exhausting daily AI quota

const primaryProvider = new NerkhAraProvider();
const secondaryProvider = new SecondaryProvider();
const talasanjProvider = new TalasanjProvider();

let inFlightFetch: Promise<FetchCycleResult> | null = null;
let schedulerTimer: NodeJS.Timeout | null = null;

export interface FetchCycleResult {
  success: boolean;
  fetchedAt: string;
  insertedCount: number;
  skippedDuplicateCount: number;
  rejectedCount: number;
  reviewCount: number;
  auxiliaryUsed?: boolean;
  error?: string;
}

export const PriceService = {
  lastSuccessfulFetchAt: null as string | null,
  lastAttemptAt: null as string | null,
  lastError: null as string | null,
  lastManualRefreshAtMs: 0,
  lastSecondaryFetchAtMs: 0,
  lastTalasanjFetchAtMs: 0,
  lastTalasanjQuotes: [] as RawProviderQuote[],
  lastSecondaryQuotes: [] as RawProviderQuote[],
  lastAutoAiInspectAtMs: 0,
  isFetching: false,

  getRefreshIntervalSeconds(): number {
    const raw = Number.parseInt(SystemRepository.getSetting('refresh_interval_seconds'), 10);
    if (Number.isFinite(raw) && raw >= 20 && raw <= 3600) {
      return raw;
    }
    return 20;
  },

  getSecondaryIntervalSeconds(): number {
    const raw = Number.parseInt(SystemRepository.getSetting('secondary_interval_seconds'), 10);
    if (Number.isFinite(raw) && raw <= 86400 && raw >= 60) {
      return raw;
    }
    return 1800;
  },

  getAuxiliaryIntervalSeconds(): number {
    const raw = Number.parseInt(SystemRepository.getSetting('auxiliary_interval_seconds'), 10);
    if (Number.isFinite(raw) && raw >= 20 && raw <= 3600) {
      return raw;
    }
    return 20;
  },

  getLatestAuxiliaryQuotes(): RawProviderQuote[] {
    return [...this.lastTalasanjQuotes, ...this.lastSecondaryQuotes];
  },

  startScheduler(): void {
    this.stopScheduler();
    const intervalMs = this.getRefreshIntervalSeconds() * 1000;
    schedulerTimer = setInterval(() => {
      void this.refreshPrices('scheduler');
    }, intervalMs);
    SystemRepository.log(
      'scheduler',
      'INFO',
      `زمان‌بندی بروزرسانی خودکار با فاصله ${this.getRefreshIntervalSeconds()} ثانیه فعال شد.`
    );
  },

  stopScheduler(): void {
    if (schedulerTimer) {
      clearInterval(schedulerTimer);
      schedulerTimer = null;
    }
  },

  restartScheduler(): void {
    this.startScheduler();
  },

  async refreshPrices(
    trigger: 'startup' | 'scheduler' | 'manual' | 'admin',
    options: {skipAutoAi?: boolean} = {}
  ): Promise<FetchCycleResult> {
    if (inFlightFetch) {
      return inFlightFetch;
    }

    if (trigger === 'manual') {
      const now = Date.now();
      if (now - this.lastManualRefreshAtMs < MANUAL_COOLDOWN_MS) {
        const waitSec = Math.ceil((MANUAL_COOLDOWN_MS - (now - this.lastManualRefreshAtMs)) / 1000);
        return {
          success: true,
          fetchedAt: this.lastSuccessfulFetchAt || new Date().toISOString(),
          insertedCount: 0,
          skippedDuplicateCount: 0,
          rejectedCount: 0,
          reviewCount: 0,
          error: `لطفاً ${waitSec} ثانیه تا درخواست بعدی صبر کنید.`,
        };
      }
      this.lastManualRefreshAtMs = now;
    }

    const execute = async (): Promise<FetchCycleResult> => {
      this.isFetching = true;
      this.lastAttemptAt = new Date().toISOString();

      try {
        const nowMs = Date.now();
        const auxiliaryIntervalMs = this.getAuxiliaryIntervalSeconds() * 1000;
        const shouldFetchTalasanjNow =
          trigger === 'startup' ||
          trigger === 'admin' ||
          trigger === 'manual' ||
          nowMs - this.lastTalasanjFetchAtMs >= Math.max(0, auxiliaryIntervalMs - 2000);

        const [primaryResult, initialTalasanjResult] = await Promise.all([
          primaryProvider.fetchLatestPrices(),
          shouldFetchTalasanjNow ? talasanjProvider.fetchLatestPrices() : Promise.resolve(null),
        ]);

        let talasanjResult = initialTalasanjResult;
        const primaryMissingAsset = TARGET_ASSETS.some(
          (asset) => !primaryResult.quotes.some((q) => q.assetType === asset)
        );
        // If primary failed or missed an asset and Talasanj wasn't fetched yet in this round, fetch Talasanj immediately as fallback
        if (!talasanjResult && (primaryResult.error || primaryMissingAsset)) {
          talasanjResult = await talasanjProvider.fetchLatestPrices();
        }

        let talasanjQuotes: RawProviderQuote[] = this.lastTalasanjQuotes;
        if (talasanjResult) {
          this.lastTalasanjFetchAtMs = nowMs;
          if (talasanjResult.error && talasanjResult.quotes.length === 0) {
            SystemRepository.log(
              'talasanj_provider',
              'WARN',
              `خطا در دریافت از منبع کمکی طلاسنج: ${talasanjResult.error}`
            );
          } else if (talasanjResult.quotes.length > 0) {
            talasanjQuotes = talasanjResult.quotes;
            this.lastTalasanjQuotes = talasanjQuotes;
          }
        }

        let secondaryQuotes: RawProviderQuote[] = [];
        const secondaryIntervalMs = this.getSecondaryIntervalSeconds() * 1000;
        const shouldFetchSecondary =
          secondaryProvider.isConfigured() &&
          (trigger === 'startup' ||
            trigger === 'admin' ||
            nowMs - this.lastSecondaryFetchAtMs >= secondaryIntervalMs);

        if (shouldFetchSecondary) {
          this.lastSecondaryFetchAtMs = nowMs;
          const secResult = await secondaryProvider.fetchLatestPrices();
          secondaryQuotes = secResult.quotes;
          if (secResult.quotes.length > 0) {
            this.lastSecondaryQuotes = secResult.quotes;
          }
          if (secResult.error && secResult.quotes.length === 0) {
            SystemRepository.log('secondary_provider', 'WARN', `خطا در منبع دوم (EZRate): ${secResult.error}`);
          } else if (secResult.quotes.length > 0) {
            const secOutcomes = ValidationService.validateBatch(secResult.quotes);
            for (const sq of secResult.quotes) {
              const so = secOutcomes.get(sq);
              if (!so) continue;
              const secRef =
                typeof sq.referencePrice === 'number' && Number.isFinite(sq.referencePrice)
                  ? sq.referencePrice
                  : 0;
              PriceRepository.insertIfNotDuplicate({
                asset_type: sq.assetType,
                buy_price: sq.buyPrice,
                sell_price: sq.sellPrice,
                reference_price: secRef,
                currency: sq.currency || 'UNKNOWN',
                unit: sq.unit || 'نامشخص',
                source: sq.source,
                source_timestamp: sq.sourceTimestamp || secResult.fetchedAt,
                received_at: sq.receivedAt,
                validation_status: so.status,
                inspection_status: 'PENDING',
                change_pct: sq.changePct,
                spread_pct: sq.spreadPct,
                sources_count: sq.sourcesCount,
                method: sq.method,
                validation_notes: so.notes.length > 0 ? so.notes.join(' | ') : null,
                is_stale: so.isStale,
              });
            }
          }
        }

        if (
          primaryResult.error &&
          primaryResult.quotes.length === 0 &&
          talasanjQuotes.length === 0 &&
          secondaryQuotes.length === 0
        ) {
          this.lastError = `خطا در دریافت از سرویس قیمت (${primaryResult.error})`;
          SystemRepository.log('price_provider', 'ERROR', this.lastError);
          return {
            success: false,
            fetchedAt: primaryResult.fetchedAt,
            insertedCount: 0,
            skippedDuplicateCount: 0,
            rejectedCount: 0,
            reviewCount: 0,
            error: this.lastError,
          };
        }

        const outcomes = ValidationService.validateBatch(primaryResult.quotes);
        const talasanjOutcomes = ValidationService.validateBatch(talasanjQuotes);

        // Cross-source divergence check against EZRate and Talasanj
        for (const quote of primaryResult.quotes) {
          const outcome = outcomes.get(quote);
          if (!outcome || outcome.status === 'REJECTED' || quote.referencePrice === null) continue;

          const matchSec = secondaryQuotes.find((s) => s.assetType === quote.assetType);
          if (matchSec?.referencePrice && matchSec.currency === quote.currency) {
            const diffPct =
              Math.abs(quote.referencePrice - matchSec.referencePrice) / quote.referencePrice;
            if (diffPct > 0.025) {
              outcome.status = 'REVIEW';
              outcome.notes.push(
                `اختلاف ${(diffPct * 100).toFixed(2)}٪ بین منبع اصلی و منبع دوم (${matchSec.source}).`
              );
            }
          }

          const matchTalasanj = talasanjQuotes.find((t) => t.assetType === quote.assetType);
          if (matchTalasanj?.referencePrice && matchTalasanj.currency === quote.currency) {
            const diffPct =
              Math.abs(quote.referencePrice - matchTalasanj.referencePrice) / quote.referencePrice;
            if (diffPct > 0.035) {
              outcome.status = 'REVIEW';
              outcome.notes.push(
                `اختلاف ${(diffPct * 100).toFixed(2)}٪ بین منبع اصلی و منبع کمکی طلاسنج.`
              );
            }
          }
        }

        let insertedCount = 0;
        let skippedDuplicateCount = 0;
        let rejectedCount = 0;
        let reviewCount = 0;
        const newlyInsertedForAi: PriceRecord[] = [];
        const latestRecordsForAi: PriceRecord[] = [];
        const primaryHandledAssets = new Map<
          AssetType,
          {
            rejected: boolean;
            isHealthyFresh: boolean;
            sourceTimestampMs: number;
            referencePrice: number;
          }
        >();

        for (const quote of primaryResult.quotes) {
          const outcome = outcomes.get(quote);
          if (!outcome) continue;

          if (outcome.status === 'REJECTED') rejectedCount++;
          if (outcome.status === 'REVIEW') reviewCount++;

          const referencePrice =
            typeof quote.referencePrice === 'number' && Number.isFinite(quote.referencePrice)
              ? quote.referencePrice
              : 0;

          const {inserted, record} = PriceRepository.insertIfNotDuplicate({
            asset_type: quote.assetType,
            buy_price: quote.buyPrice,
            sell_price: quote.sellPrice,
            reference_price: referencePrice,
            currency: quote.currency || 'UNKNOWN',
            unit: quote.unit || 'نامشخص',
            source: quote.source,
            source_timestamp: quote.sourceTimestamp || primaryResult.fetchedAt,
            received_at: quote.receivedAt,
            validation_status: outcome.status,
            inspection_status: outcome.status === 'REJECTED' ? 'SKIPPED' : 'PENDING',
            change_pct: quote.changePct,
            spread_pct: quote.spreadPct,
            sources_count: quote.sourcesCount,
            method: quote.method,
            validation_notes: outcome.notes.length > 0 ? outcome.notes.join(' | ') : null,
            is_stale: outcome.isStale,
          });

          const tsMs = quote.sourceTimestamp ? Date.parse(quote.sourceTimestamp) : 0;
          primaryHandledAssets.set(quote.assetType, {
            rejected: outcome.status === 'REJECTED',
            isHealthyFresh: outcome.status !== 'REJECTED' && !outcome.isStale,
            sourceTimestampMs: Number.isNaN(tsMs) ? 0 : tsMs,
            referencePrice,
          });

          if (inserted && record) {
            insertedCount++;
            if (record.validation_status !== 'REJECTED') {
              newlyInsertedForAi.push(record);
            }
          } else {
            skippedDuplicateCount++;
          }

          if (record && record.validation_status !== 'REJECTED') {
            latestRecordsForAi.push(record);
          }
        }

        // Auxiliary Talasanj sync & rescue: fill missing/rejected assets OR apply fresher 20s Talasanj updates
        const auxiliaryRescuedAssets: AssetType[] = [];
        for (const assetType of TARGET_ASSETS) {
          const primaryState = primaryHandledAssets.get(assetType);
          const talQuote = talasanjQuotes.find((q) => q.assetType === assetType);
          if (!talQuote) continue;

          const talOutcome = talasanjOutcomes.get(talQuote);
          if (!talOutcome || talOutcome.status === 'REJECTED') continue;

          const talTsMs = talQuote.sourceTimestamp ? Date.parse(talQuote.sourceTimestamp) : 0;
          const isTalFresh = !talOutcome.isStale && Number.isFinite(talTsMs) && talTsMs > 0;
          const talRef =
            typeof talQuote.referencePrice === 'number' && Number.isFinite(talQuote.referencePrice)
              ? talQuote.referencePrice
              : 0;
          const talIsNewer = isTalFresh && (!primaryState || talTsMs > primaryState.sourceTimestampMs);
          const talHasNewPrice = primaryState ? talRef !== primaryState.referencePrice : true;

          const needsRescue =
            !primaryState ||
            primaryState.rejected ||
            (!primaryState.isHealthyFresh && talIsNewer) ||
            (talIsNewer && (talHasNewPrice || talTsMs - primaryState.sourceTimestampMs >= 20000));

          if (!needsRescue) continue;

          const refPrice =
            typeof talQuote.referencePrice === 'number' && Number.isFinite(talQuote.referencePrice)
              ? talQuote.referencePrice
              : 0;
          const auxNote = talOutcome.notes.length > 0
            ? `${talOutcome.notes.join(' | ')} | دریافت‌شده از منبع کمکی طلاسنج`
            : 'دریافت‌شده از منبع کمکی طلاسنج (پشتیبان/تازه‌سازی)';

          const {inserted, record} = PriceRepository.insertIfNotDuplicate({
            asset_type: talQuote.assetType,
            buy_price: talQuote.buyPrice,
            sell_price: talQuote.sellPrice,
            reference_price: refPrice,
            currency: talQuote.currency || 'UNKNOWN',
            unit: talQuote.unit || 'نامشخص',
            source: talQuote.source,
            source_timestamp: talQuote.sourceTimestamp || talQuote.receivedAt,
            received_at: talQuote.receivedAt,
            validation_status: talOutcome.status,
            inspection_status: 'PENDING',
            change_pct: talQuote.changePct,
            spread_pct: talQuote.spreadPct,
            sources_count: talQuote.sourcesCount,
            method: talQuote.method,
            validation_notes: auxNote,
            is_stale: talOutcome.isStale,
          });

          auxiliaryRescuedAssets.push(assetType);
          if (inserted && record) {
            insertedCount++;
            newlyInsertedForAi.push(record);
          } else {
            skippedDuplicateCount++;
          }
          if (record) {
            const idx = latestRecordsForAi.findIndex((r) => r.asset_type === assetType);
            if (idx >= 0) {
              latestRecordsForAi[idx] = record;
            } else {
              latestRecordsForAi.push(record);
            }
          }
        }

        const effectiveFetchedAt =
          primaryResult.quotes.length > 0
            ? primaryResult.fetchedAt
            : talasanjResult?.fetchedAt || primaryResult.fetchedAt;
        this.lastSuccessfulFetchAt = effectiveFetchedAt;
        this.lastError = null;

        if (primaryResult.error && auxiliaryRescuedAssets.length > 0) {
          SystemRepository.log(
            'talasanj_provider',
            'WARN',
            `منبع اصلی با خطا (${primaryResult.error}) مواجه شد؛ نرخ دارایی‌های (${auxiliaryRescuedAssets.join(', ')}) از منبع کمکی طلاسنج دریافت و بروزرسانی شد.`
          );
        } else if (auxiliaryRescuedAssets.length > 0) {
          SystemRepository.log(
            'talasanj_provider',
            'INFO',
            `بروزرسانی کمکی طلاسنج برای دارایی‌های (${auxiliaryRescuedAssets.join(', ')}) انجام شد.`
          );
        }

        SystemRepository.log(
          'price_provider',
          'INFO',
          `دریافت موفق (${trigger}): ${insertedCount} رکورد جدید، ${skippedDuplicateCount} تکراری، ${reviewCount} نیازمند بررسی، ${rejectedCount} ردشده.`
        );

        // Trigger AI inspection immediately on anomalies/manual/startup, or at most every 5m during 20s scheduler ticks
        const nowForAi = Date.now();
        const schedulerAiDue =
          trigger !== 'scheduler' ||
          reviewCount > 0 ||
          nowForAi - this.lastAutoAiInspectAtMs >= AUTO_AI_SCHEDULER_COOLDOWN_MS;
        const needsAi =
          !options.skipAutoAi &&
          (newlyInsertedForAi.length > 0 || reviewCount > 0) &&
          schedulerAiDue;
        if (needsAi && latestRecordsForAi.length > 0) {
          this.lastAutoAiInspectAtMs = nowForAi;
          void InspectionService.inspectBatch(latestRecordsForAi, {
            secondaryQuotes: this.getLatestAuxiliaryQuotes(),
            feedTelemetry: {
              trigger,
              lastSuccessfulFetchAt: this.lastSuccessfulFetchAt,
              lastAttemptAt: this.lastAttemptAt,
              lastError: this.lastError,
              insertedCount,
              skippedDuplicateCount,
            },
          });
        }

        return {
          success: true,
          fetchedAt: effectiveFetchedAt,
          insertedCount,
          skippedDuplicateCount,
          rejectedCount,
          reviewCount,
          auxiliaryUsed: auxiliaryRescuedAssets.length > 0,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'UNKNOWN_FETCH_ERROR';
        this.lastError = `خطای غیرمنتظره در بروزرسانی قیمت: ${msg}`;
        SystemRepository.log('price_provider', 'ERROR', this.lastError);
        return {
          success: false,
          fetchedAt: new Date().toISOString(),
          insertedCount: 0,
          skippedDuplicateCount: 0,
          rejectedCount: 0,
          reviewCount: 0,
          error: this.lastError,
        };
      } finally {
        this.isFetching = false;
      }
    };

    inFlightFetch = execute();
    try {
      return await inFlightFetch;
    } finally {
      inFlightFetch = null;
    }
  },

  getLatestApprovedPublicPrices(): {
    assets: Record<AssetType, PublicAssetPrice | null>;
    staleWarning: boolean;
    lastSuccessfulFetch: string | null;
    serviceAvailable: boolean;
    error: string | null;
    androidWidget: AndroidWidgetPayload;
  } {
    const assets: Record<AssetType, PublicAssetPrice | null> = {
      gold_18k: null,
      gold_mesghal: null,
      xau: null,
    };

    const nowMs = Date.now();
    let anyStale = false;
    let newestTs: string | null = null;

    for (const assetType of TARGET_ASSETS) {
      const latest = PriceRepository.getLatestApprovedByAsset(assetType);
      if (!latest) continue;

      const prev = PriceRepository.getPreviousApprovedByAsset(assetType, latest.id);
      let computedChangePct: number | null = null;
      if (prev && prev.reference_price > 0) {
        computedChangePct = Number(
          (((latest.reference_price - prev.reference_price) / prev.reference_price) * 100).toFixed(2)
        );
      }

      const sourceMs = Date.parse(latest.source_timestamp);
      const ageMs = Number.isNaN(sourceMs) ? STALE_THRESHOLD_MS + 1 : Math.max(0, nowMs - sourceMs);
      const ageMinutes = Math.floor(ageMs / 60000);
      const isStale = ageMs > STALE_THRESHOLD_MS || latest.is_stale === 1;
      if (isStale) anyStale = true;

      if (!newestTs || latest.source_timestamp > newestTs) {
        newestTs = latest.source_timestamp;
      }

      const meta = ASSET_META[assetType];
      assets[assetType] = {
        assetType,
        titleFa: meta.titleFa,
        subtitleFa: meta.subtitleFa,
        buyPrice: latest.buy_price,
        sellPrice: latest.sell_price,
        referencePrice: latest.reference_price,
        hasIndependentBuySell: latest.buy_price !== null && latest.sell_price !== null,
        currency: latest.currency,
        unitFa: latest.unit || meta.unitFa,
        changePct: latest.change_pct,
        computedChangePct,
        sourceTimestamp: latest.source_timestamp,
        receivedAt: latest.received_at,
        validationStatus: latest.validation_status,
        inspectionStatus: latest.inspection_status,
        isStale,
        ageMinutes,
        validationNotes: latest.validation_notes,
      };
    }

    const effectiveLastFetch =
      this.lastSuccessfulFetchAt ||
      assets.gold_18k?.receivedAt ||
      assets.gold_mesghal?.receivedAt ||
      assets.xau?.receivedAt ||
      null;

    if (effectiveLastFetch) {
      const fetchAgeMs = nowMs - Date.parse(effectiveLastFetch);
      if (fetchAgeMs > STALE_THRESHOLD_MS) anyStale = true;
    }

    const androidWidget: AndroidWidgetPayload = {
      gold18k: {
        price: assets.gold_18k?.referencePrice ?? null,
        unit: assets.gold_18k?.currency ?? 'IRT',
        changePct: assets.gold_18k?.changePct ?? assets.gold_18k?.computedChangePct ?? null,
        status: assets.gold_18k?.validationStatus ?? null,
      },
      mesghal: {
        price: assets.gold_mesghal?.referencePrice ?? null,
        unit: assets.gold_mesghal?.currency ?? 'IRT',
        changePct: assets.gold_mesghal?.changePct ?? assets.gold_mesghal?.computedChangePct ?? null,
        status: assets.gold_mesghal?.validationStatus ?? null,
      },
      xau: {
        price: assets.xau?.referencePrice ?? null,
        unit: assets.xau?.currency ?? 'USD',
        changePct: assets.xau?.changePct ?? assets.xau?.computedChangePct ?? null,
        status: assets.xau?.validationStatus ?? null,
      },
      lastUpdatedUtc: newestTs,
      dataTrustStatus:
        assets.gold_18k || assets.gold_mesghal || assets.xau ? 'APPROVED' : 'UNAVAILABLE',
      isStale: anyStale,
    };

    return {
      assets,
      staleWarning: anyStale,
      lastSuccessfulFetch: effectiveLastFetch,
      serviceAvailable: this.lastError === null,
      error: this.lastError,
      androidWidget,
    };
  },

  getProviderDiagnostics() {
    return {
      primary: {
        id: primaryProvider.id,
        configured: primaryProvider.isConfigured(),
      },
      auxiliary: {
        id: talasanjProvider.id,
        configured: talasanjProvider.isConfigured(),
        intervalSeconds: this.getAuxiliaryIntervalSeconds(),
        ...talasanjProvider.getDiagnostics(),
      },
      secondary: {
        id: secondaryProvider.id,
        configured: secondaryProvider.isConfigured(),
        intervalSeconds: this.getSecondaryIntervalSeconds(),
        ...secondaryProvider.getDiagnostics(),
      },
    };
  },
};
