import {PriceRepository} from '../database/PriceRepository.ts';
import {SystemRepository} from '../database/SystemRepository.ts';
import {NerkhAraProvider} from '../providers/NerkhAraProvider.ts';
import type {ProviderFetchResult} from '../providers/PriceProvider.ts';
import {SecondaryProvider} from '../providers/SecondaryProvider.ts';
import {TalasanjProvider} from '../providers/TalasanjProvider.ts';
import type {
  AndroidWidgetPayload,
  AssetType,
  PriceRecord,
  PricingSettingsConfig,
  ProviderComparisonRow,
  ProviderHealthStatus,
  ProviderSourceId,
  PublicAssetPrice,
  RawProviderQuote,
  SourceSpreadComparison,
} from '../types/market.ts';
import {InspectionService} from './InspectionService.ts';
import {
  PROVIDER_LABELS_FA,
  calculateBuySellPrices,
  parsePricingConfigFromSettings,
} from './PricingEngine.ts';
import {ValidationService, type ValidationOutcome} from './ValidationService.ts';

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
const ALL_PROVIDERS: ProviderSourceId[] = ['talasanj', 'ezrate', 'nerkhara'];
const STALE_THRESHOLD_MS = 10 * 60 * 1000; // 10 minutes
const MANUAL_COOLDOWN_MS = 10 * 1000; // 10 seconds cooldown against excessive manual clicks
const AUTO_AI_SCHEDULER_COOLDOWN_MS = 5 * 60 * 1000; // Prevent 20s price ticks from exhausting daily AI quota

const nerkharaProvider = new NerkhAraProvider();
const ezrateProvider = new SecondaryProvider();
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
  activeSources?: Record<AssetType, string | null>;
  error?: string;
}

export const PriceService = {
  lastSuccessfulFetchAt: null as string | null,
  lastAttemptAt: null as string | null,
  lastError: null as string | null,
  lastManualRefreshAtMs: 0,
  lastSecondaryFetchAtMs: 0,
  lastAuxiliaryFetchAtMs: 0,
  lastProviderQuotes: {
    talasanj: [] as RawProviderQuote[],
    ezrate: [] as RawProviderQuote[],
    nerkhara: [] as RawProviderQuote[],
  } as Record<ProviderSourceId, RawProviderQuote[]>,
  lastProviderErrors: {
    talasanj: null as string | null,
    ezrate: null as string | null,
    nerkhara: null as string | null,
  } as Record<ProviderSourceId, string | null>,
  lastAutoAiInspectAtMs: 0,
  isFetching: false,

  getPricingConfig(): PricingSettingsConfig {
    return parsePricingConfigFromSettings(SystemRepository.getAllSettings());
  },

  getRefreshIntervalSeconds(): number {
    return this.getPricingConfig().refreshIntervalSeconds;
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
    return [
      ...this.lastProviderQuotes.talasanj,
      ...this.lastProviderQuotes.ezrate,
      ...this.lastProviderQuotes.nerkhara,
    ];
  },

  getProviderPriorityOrder(config: PricingSettingsConfig): ProviderSourceId[] {
    const ordered: ProviderSourceId[] = [];
    const pushIfValid = (id: ProviderSourceId | 'none') => {
      if (id === 'none') return;
      if (!config.providerEnabled[id]) return;
      if (!ordered.includes(id)) ordered.push(id);
    };

    pushIfValid(config.primaryProvider);
    pushIfValid(config.fallbackProvider);
    for (const id of ALL_PROVIDERS) {
      pushIfValid(id);
    }
    return ordered;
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

  async fetchSingleProvider(providerId: ProviderSourceId): Promise<ProviderFetchResult> {
    if (providerId === 'talasanj') return talasanjProvider.fetchLatestPrices();
    if (providerId === 'ezrate') return ezrateProvider.fetchLatestPrices();
    return nerkharaProvider.fetchLatestPrices();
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
        const config = this.getPricingConfig();
        const priorityOrder = this.getProviderPriorityOrder(config);

        if (priorityOrder.length === 0) {
          this.lastError = 'هیچ منبع قیمتی در پنل مدیریت فعال نیست.';
          SystemRepository.log('price_provider', 'WARN', this.lastError);
          return {
            success: false,
            fetchedAt: new Date().toISOString(),
            insertedCount: 0,
            skippedDuplicateCount: 0,
            rejectedCount: 0,
            reviewCount: 0,
            error: this.lastError,
          };
        }

        const nowMs = Date.now();
        const auxIntervalMs = this.getAuxiliaryIntervalSeconds() * 1000;
        const secIntervalMs = this.getSecondaryIntervalSeconds() * 1000;

        // Determine which enabled providers should fetch on this round
        const shouldFetch = (id: ProviderSourceId): boolean => {
          if (!config.providerEnabled[id]) return false;
          if (id === 'ezrate' && !ezrateProvider.isConfigured()) return false;
          if (id === config.primaryProvider) return true;
          if (trigger === 'startup' || trigger === 'admin' || trigger === 'manual') return true;
          if (id === 'ezrate') {
            return nowMs - this.lastSecondaryFetchAtMs >= secIntervalMs;
          }
          return nowMs - this.lastAuxiliaryFetchAtMs >= Math.max(0, auxIntervalMs - 2000);
        };

        const initialTargets = priorityOrder.filter(shouldFetch);
        const resultsMap = new Map<ProviderSourceId, ProviderFetchResult>();

        const fetchedResults = await Promise.all(
          initialTargets.map(async (id) => ({
            id,
            result: await this.fetchSingleProvider(id),
          }))
        );

        for (const {id, result} of fetchedResults) {
          resultsMap.set(id, result);
          if (id === 'ezrate') this.lastSecondaryFetchAtMs = nowMs;
          if (id !== config.primaryProvider && id !== 'ezrate') this.lastAuxiliaryFetchAtMs = nowMs;

          if (result.quotes.length > 0) {
            this.lastProviderQuotes[id] = result.quotes;
            this.lastProviderErrors[id] = null;
          } else if (result.error) {
            this.lastProviderErrors[id] = result.error;
          }
        }

        // Immediate fallback fetch: if any target asset lacks a fresh quote from fetched providers, query remaining enabled providers
        const checkAnyAssetNeedsFallback = (): boolean => {
          for (const assetType of TARGET_ASSETS) {
            const hasFromFetched = priorityOrder.some((id) => {
              const res = resultsMap.get(id);
              return res?.quotes.some((q) => q.assetType === assetType && q.referencePrice && q.referencePrice > 0);
            });
            if (!hasFromFetched) return true;
          }
          return false;
        };

        if (checkAnyAssetNeedsFallback()) {
          for (const id of priorityOrder) {
            if (resultsMap.has(id)) continue;
            if (id === 'ezrate' && !ezrateProvider.isConfigured()) continue;
            const res = await this.fetchSingleProvider(id);
            resultsMap.set(id, res);
            if (id === 'ezrate') this.lastSecondaryFetchAtMs = nowMs;
            if (res.quotes.length > 0) {
              this.lastProviderQuotes[id] = res.quotes;
              this.lastProviderErrors[id] = null;
            } else if (res.error) {
              this.lastProviderErrors[id] = res.error;
            }
            if (!checkAnyAssetNeedsFallback()) break;
          }
        }

        // Validate each provider's quotes
        const outcomesByProvider = new Map<
          ProviderSourceId,
          Map<RawProviderQuote, ValidationOutcome>
        >();
        for (const id of priorityOrder) {
          const quotes = resultsMap.get(id)?.quotes || this.lastProviderQuotes[id] || [];
          if (quotes.length > 0) {
            outcomesByProvider.set(id, ValidationService.validateBatch(quotes));
          }
        }

        // Cross-source divergence check among currently active providers
        for (const id of priorityOrder) {
          const resQuotes = resultsMap.get(id)?.quotes || [];
          const outcomes = outcomesByProvider.get(id);
          if (!outcomes || resQuotes.length === 0) continue;

          for (const quote of resQuotes) {
            const outcome = outcomes.get(quote);
            if (!outcome || outcome.status === 'REJECTED' || !quote.referencePrice) continue;

            for (const otherId of priorityOrder) {
              if (otherId === id) continue;
              const otherQuotes = resultsMap.get(otherId)?.quotes || this.lastProviderQuotes[otherId] || [];
              const otherMatch = otherQuotes.find(
                (oq) => oq.assetType === quote.assetType && oq.currency === quote.currency && oq.referencePrice
              );
              if (!otherMatch?.referencePrice) continue;
              const diffPct =
                Math.abs(quote.referencePrice - otherMatch.referencePrice) / quote.referencePrice;
              if (diffPct > 0.035) {
                outcome.status = 'REVIEW';
                outcome.notes.push(
                  `اختلاف ${(diffPct * 100).toFixed(2)}٪ بین ${PROVIDER_LABELS_FA[id]} و ${PROVIDER_LABELS_FA[otherId]}.`
                );
              }
            }
          }
        }

        let insertedCount = 0;
        let skippedDuplicateCount = 0;
        let rejectedCount = 0;
        let reviewCount = 0;
        let auxiliaryUsed = false;
        const newlyInsertedForAi: PriceRecord[] = [];
        const latestRecordsForAi: PriceRecord[] = [];
        const activeSources: Record<AssetType, string | null> = {
          gold_18k: null,
          gold_mesghal: null,
          xau: null,
        };

        // For each target asset, pick the highest-priority valid quote (preferring live fresh fetch, then healthy cached)
        for (const assetType of TARGET_ASSETS) {
          let chosen: {
            providerId: ProviderSourceId;
            quote: RawProviderQuote;
            outcome: ValidationOutcome;
          } | null = null;

          // Pass 1: fresh quote received in THIS fetch round, non-rejected, non-stale
          for (const pid of priorityOrder) {
            const res = resultsMap.get(pid);
            if (!res) continue;
            const quote = res.quotes.find((q) => q.assetType === assetType);
            if (!quote) continue;
            const outcome = outcomesByProvider.get(pid)?.get(quote);
            if (!outcome) continue;

            if (outcome.status === 'REJECTED') {
              rejectedCount++;
              // Audit rejected quote into DB so Admin Rejected tab logs it
              PriceRepository.insertIfNotDuplicate({
                asset_type: quote.assetType,
                buy_price: quote.buyPrice,
                sell_price: quote.sellPrice,
                reference_price:
                  typeof quote.referencePrice === 'number' && Number.isFinite(quote.referencePrice)
                    ? quote.referencePrice
                    : 0,
                currency: quote.currency || 'UNKNOWN',
                unit: quote.unit || 'نامشخص',
                source: quote.source,
                source_timestamp: quote.sourceTimestamp || res.fetchedAt,
                received_at: quote.receivedAt,
                validation_status: 'REJECTED',
                inspection_status: 'SKIPPED',
                change_pct: quote.changePct,
                spread_pct: quote.spreadPct,
                sources_count: quote.sourcesCount,
                method: quote.method,
                validation_notes: outcome.notes.join(' | ') || null,
                is_stale: outcome.isStale,
              });
              continue;
            }

            if (!outcome.isStale) {
              chosen = {providerId: pid, quote, outcome};
              break;
            }
          }

          // Pass 2: if no fresh quote in this round, accept non-rejected quote from this round even if stale
          if (!chosen) {
            for (const pid of priorityOrder) {
              const res = resultsMap.get(pid);
              if (!res) continue;
              const quote = res.quotes.find((q) => q.assetType === assetType);
              if (!quote) continue;
              const outcome = outcomesByProvider.get(pid)?.get(quote);
              if (!outcome || outcome.status === 'REJECTED') continue;
              chosen = {providerId: pid, quote, outcome};
              break;
            }
          }

          if (!chosen) continue;

          if (chosen.outcome.status === 'REVIEW') reviewCount++;
          if (chosen.providerId !== config.primaryProvider) {
            auxiliaryUsed = true;
          }
          activeSources[assetType] = chosen.providerId;

          const refPrice =
            typeof chosen.quote.referencePrice === 'number' &&
            Number.isFinite(chosen.quote.referencePrice)
              ? chosen.quote.referencePrice
              : 0;

          const fallbackNote =
            chosen.providerId !== config.primaryProvider
              ? `دریافت از منبع جایگزین (${PROVIDER_LABELS_FA[chosen.providerId]})`
              : null;
          const combinedNotes = [
            ...chosen.outcome.notes,
            ...(fallbackNote ? [fallbackNote] : []),
          ]
            .filter(Boolean)
            .join(' | ');

          const {inserted, record} = PriceRepository.insertIfNotDuplicate({
            asset_type: chosen.quote.assetType,
            buy_price: chosen.quote.buyPrice,
            sell_price: chosen.quote.sellPrice,
            reference_price: refPrice,
            currency: chosen.quote.currency || 'UNKNOWN',
            unit: chosen.quote.unit || 'نامشخص',
            source: chosen.quote.source,
            source_timestamp: chosen.quote.sourceTimestamp || chosen.quote.receivedAt,
            received_at: chosen.quote.receivedAt,
            validation_status: chosen.outcome.status,
            inspection_status: 'PENDING',
            change_pct: chosen.quote.changePct,
            spread_pct: chosen.quote.spreadPct,
            sources_count: chosen.quote.sourcesCount,
            method: chosen.quote.method,
            validation_notes: combinedNotes || null,
            is_stale: chosen.outcome.isStale,
          });

          if (inserted && record) {
            insertedCount++;
            newlyInsertedForAi.push(record);
          } else {
            skippedDuplicateCount++;
          }
          if (record) {
            latestRecordsForAi.push(record);
          }
        }

        const primaryRes = resultsMap.get(config.primaryProvider);
        const anySucceeded = Object.values(activeSources).some(Boolean);

        if (!anySucceeded) {
          const primaryErr = primaryRes?.error || this.lastProviderErrors[config.primaryProvider] || 'ALL_SOURCES_UNAVAILABLE';
          this.lastError = `خطا در دریافت قیمت از منابع فعال (${primaryErr})`;
          SystemRepository.log('price_provider', 'ERROR', this.lastError);
          return {
            success: false,
            fetchedAt: new Date().toISOString(),
            insertedCount,
            skippedDuplicateCount,
            rejectedCount,
            reviewCount,
            error: this.lastError,
          };
        }

        const effectiveFetchedAt = new Date().toISOString();
        this.lastSuccessfulFetchAt = effectiveFetchedAt;
        this.lastError = null;

        if (auxiliaryUsed) {
          SystemRepository.log(
            'price_provider',
            'WARN',
            `منبع اصلی (${PROVIDER_LABELS_FA[config.primaryProvider]}) در دسترس نبود؛ از منبع جایگزین استفاده شد.`
          );
        }

        SystemRepository.log(
          'price_provider',
          'INFO',
          `دریافت موفق (${trigger}): ${insertedCount} رکورد جدید، ${skippedDuplicateCount} تکراری، ${reviewCount} نیازمند بررسی، ${rejectedCount} ردشده.`
        );

        // Trigger AI inspection with 5m scheduler cooldown so 20s refreshes preserve AI quota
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
          auxiliaryUsed,
          activeSources,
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

  getProviderStatus(providerId: ProviderSourceId, config: PricingSettingsConfig): ProviderHealthStatus {
    const enabled = config.providerEnabled[providerId];
    if (providerId === 'talasanj') return talasanjProvider.getStatus(enabled);
    if (providerId === 'ezrate') return ezrateProvider.getStatus(enabled);
    return nerkharaProvider.getStatus(enabled);
  },

  getLatestApprovedPublicPrices(): {
    assets: Record<AssetType, PublicAssetPrice | null>;
    staleWarning: boolean;
    lastSuccessfulFetch: string | null;
    serviceAvailable: boolean;
    error: string | null;
    pricingConfig: PricingSettingsConfig;
    androidWidget: AndroidWidgetPayload;
  } {
    const config = this.getPricingConfig();
    const priorityOrder = this.getProviderPriorityOrder(config);

    const assets: Record<AssetType, PublicAssetPrice | null> = {
      gold_18k: null,
      gold_mesghal: null,
      xau: null,
    };

    const nowMs = Date.now();
    let anyStale = false;
    let newestTs: string | null = null;

    for (const assetType of TARGET_ASSETS) {
      // Pick the latest approved record matching highest-priority active source when fresh, otherwise latest approved overall
      let latest: PriceRecord | null = null;
      for (const pid of priorityOrder) {
        const candidate = PriceRepository.getLatestApprovedByAssetAndSource(assetType, pid);
        if (!candidate) continue;
        const cMs = Date.parse(candidate.source_timestamp);
        if (!Number.isNaN(cMs) && nowMs - cMs <= STALE_THRESHOLD_MS) {
          latest = candidate;
          break;
        }
      }
      if (!latest) {
        latest = PriceRepository.getLatestApprovedByAsset(assetType);
      }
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

      const sourceId = (latest.source as ProviderSourceId) || config.primaryProvider;
      const sourceStatus: ProviderHealthStatus =
        this.lastError !== null
          ? 'OFFLINE'
          : isStale
          ? 'STALE'
          : ALL_PROVIDERS.includes(sourceId)
          ? this.getProviderStatus(sourceId, config)
          : 'ONLINE';

      const calc = calculateBuySellPrices({
        assetType,
        referencePrice: latest.reference_price,
        apiBuyPrice: latest.buy_price,
        apiSellPrice: latest.sell_price,
        config,
      });

      const meta = ASSET_META[assetType];
      assets[assetType] = {
        assetType,
        titleFa: meta.titleFa,
        subtitleFa: meta.subtitleFa,
        buyPrice: calc.buyPrice,
        sellPrice: calc.sellPrice,
        referencePrice: latest.reference_price,
        hasIndependentBuySell: calc.hasIndependentBuySell,
        pricingMode: calc.pricingMode,
        pricingSource: latest.source,
        pricingSourceLabel: ALL_PROVIDERS.includes(sourceId)
          ? PROVIDER_LABELS_FA[sourceId]
          : latest.source,
        marginApplied: calc.marginApplied,
        providerStatus: sourceStatus,
        isLive: !isStale && this.lastError === null && sourceStatus === 'ONLINE',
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
        buyPrice: assets.gold_18k?.buyPrice ?? null,
        sellPrice: assets.gold_18k?.sellPrice ?? null,
        pricingMode: assets.gold_18k?.pricingMode,
        unit: assets.gold_18k?.currency ?? 'IRT',
        changePct: assets.gold_18k?.changePct ?? assets.gold_18k?.computedChangePct ?? null,
        status: assets.gold_18k?.validationStatus ?? null,
      },
      mesghal: {
        price: assets.gold_mesghal?.referencePrice ?? null,
        buyPrice: assets.gold_mesghal?.buyPrice ?? null,
        sellPrice: assets.gold_mesghal?.sellPrice ?? null,
        pricingMode: assets.gold_mesghal?.pricingMode,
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
      pricingConfig: config,
      androidWidget,
    };
  },

  getProviderComparison(): {
    providers: ProviderComparisonRow[];
    spreads: SourceSpreadComparison[];
  } {
    const config = this.getPricingConfig();
    const talDiag = talasanjProvider.getDiagnostics();
    const ezDiag = ezrateProvider.getDiagnostics();
    const nkDiag = nerkharaProvider.getDiagnostics();

    const providers: ProviderComparisonRow[] = [
      {
        providerId: 'talasanj',
        labelFa: PROVIDER_LABELS_FA.talasanj,
        enabled: config.providerEnabled.talasanj,
        configured: talDiag.keyConfigured,
        status: talasanjProvider.getStatus(config.providerEnabled.talasanj),
        lastFetchAt: talDiag.lastFetchAt,
        lastSourceTimestamp: talDiag.lastSourceTimestamp,
        lastError: talDiag.lastError,
        quotes: talDiag.quotesMap,
      },
      {
        providerId: 'ezrate',
        labelFa: PROVIDER_LABELS_FA.ezrate,
        enabled: config.providerEnabled.ezrate,
        configured: ezDiag.keyConfigured,
        status: ezrateProvider.getStatus(config.providerEnabled.ezrate),
        lastFetchAt: ezDiag.lastFetchAt,
        lastSourceTimestamp: ezDiag.lastSourceTimestamp,
        lastError: ezDiag.lastError,
        quotes: ezDiag.quotesMap,
      },
      {
        providerId: 'nerkhara',
        labelFa: PROVIDER_LABELS_FA.nerkhara,
        enabled: config.providerEnabled.nerkhara,
        configured: nerkharaProvider.isConfigured(),
        status: nerkharaProvider.getStatus(config.providerEnabled.nerkhara),
        lastFetchAt: nkDiag.lastFetchAt,
        lastSourceTimestamp: nkDiag.lastSourceTimestamp,
        lastError: nkDiag.lastError,
        quotes: nkDiag.quotesMap,
      },
    ];

    const spreads: SourceSpreadComparison[] = [];
    for (const assetType of ['gold_18k', 'gold_mesghal'] as const) {
      for (let i = 0; i < providers.length; i++) {
        for (let j = i + 1; j < providers.length; j++) {
          const a = providers[i];
          const b = providers[j];
          const qa = a.quotes[assetType];
          const qb = b.quotes[assetType];
          if (
            qa?.referencePrice &&
            qb?.referencePrice &&
            qa.referencePrice > 0 &&
            qb.referencePrice > 0 &&
            qa.currency === qb.currency
          ) {
            const diffToman = Math.round(qa.referencePrice - qb.referencePrice);
            const base = Math.min(qa.referencePrice, qb.referencePrice);
            const diffPct = Number(((Math.abs(diffToman) / base) * 100).toFixed(2));
            spreads.push({
              assetType,
              sourceA: a.providerId,
              sourceB: b.providerId,
              labelA: a.labelFa,
              labelB: b.labelFa,
              priceA: qa.referencePrice,
              priceB: qb.referencePrice,
              diffToman,
              diffPct,
            });
          }
        }
      }
    }

    return {providers, spreads};
  },

  getProviderDiagnostics() {
    const config = this.getPricingConfig();
    const comparison = this.getProviderComparison();
    return {
      primary: {
        id: config.primaryProvider,
        labelFa: PROVIDER_LABELS_FA[config.primaryProvider],
        configured: true,
      },
      fallback: {
        id: config.fallbackProvider,
        labelFa:
          config.fallbackProvider === 'none'
            ? 'غیرفعال'
            : PROVIDER_LABELS_FA[config.fallbackProvider],
      },
      auxiliary: {
        id: talasanjProvider.id,
        configured: talasanjProvider.isConfigured(),
        intervalSeconds: this.getAuxiliaryIntervalSeconds(),
        ...talasanjProvider.getDiagnostics(),
      },
      secondary: {
        id: ezrateProvider.id,
        configured: ezrateProvider.isConfigured(),
        intervalSeconds: this.getSecondaryIntervalSeconds(),
        ...ezrateProvider.getDiagnostics(),
      },
      nerkhara: {
        id: nerkharaProvider.id,
        configured: nerkharaProvider.isConfigured(),
        ...nerkharaProvider.getDiagnostics(),
      },
      comparison,
    };
  },
};
