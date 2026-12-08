import {SystemRepository} from '../database/SystemRepository.ts';
import type {AssetType, ProviderComparisonQuote, ProviderHealthStatus, RawProviderQuote} from '../types/market.ts';
import type {PriceProvider, ProviderFetchResult} from './PriceProvider.ts';

interface EzRateItem {
  symbol?: string;
  code?: string;
  name?: string;
  category?: string;
  market?: string;
  buy?: unknown;
  sell?: unknown;
  usd?: unknown;
  change_pct?: unknown;
  sources?: unknown;
  low_sources?: unknown;
  updated_at?: string | null;
  quote?: string;
}

interface EzRateRatesResponse {
  data?: EzRateItem[];
  meta?: {
    as_of?: string;
    freshness_sec?: number;
    quote?: string;
  };
  error?: {
    code?: string;
    message?: string;
  };
}

export interface EzRateDiagnostics {
  baseUrl: string;
  keyConfigured: boolean;
  remainingDay: number | null;
  remainingMonth: number | null;
  freshnessSec: number | null;
  lastFetchAt: string | null;
  lastSourceTimestamp: string | null;
  lastError: string | null;
  quotesMap: Partial<Record<AssetType, ProviderComparisonQuote>>;
}

const DEFAULT_EZRATE_BASE_URL = 'https://api.ezrate.me/v1';

const EZRATE_SYMBOL_MAP: Record<string, AssetType> = {
  g18: 'gold_18k',
  mesghal: 'gold_mesghal',
  ounce: 'xau',
};

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

function normalizeIsoTimestamp(ts: string | null | undefined): string | null {
  if (!ts || typeof ts !== 'string') return null;
  const parsed = Date.parse(ts.trim());
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

function isDisallowedHost(url: URL): boolean {
  const hostname = url.hostname.toLowerCase();
  return (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '::1' ||
    hostname === '169.254.169.254' ||
    hostname.startsWith('10.') ||
    hostname.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostname)
  );
}

/**
 * SecondaryProvider connects to the real EZRate REST API (https://api.ezrate.me/v1)
 * using the server-side EZRATE_API_KEY secret via X-API-Key header.
 * Normalizes any IRR domestic outputs into Toman (IRT) and preserves independent buy/sell prices.
 */
export class SecondaryProvider implements PriceProvider {
  readonly id = 'ezrate';
  readonly label = 'ایزی‌ریت (EZRate)';

  diagnostics: EzRateDiagnostics = {
    baseUrl: this.getBaseUrl(),
    keyConfigured: this.isConfigured(),
    remainingDay: null,
    remainingMonth: null,
    freshnessSec: null,
    lastFetchAt: null,
    lastSourceTimestamp: null,
    lastError: null,
    quotesMap: {},
  };

  getBaseUrl(): string {
    const fromEnv = (process.env.EZRATE_API_BASE_URL || '').trim().replace(/\/+$/, '');
    if (fromEnv) return fromEnv;
    const fromDb = SystemRepository.getSetting('secondary_provider_url').trim().replace(/\/+$/, '');
    if (fromDb) return fromDb;
    return DEFAULT_EZRATE_BASE_URL;
  }

  private getApiKey(): string {
    return (process.env.EZRATE_API_KEY || '').trim();
  }

  isConfigured(): boolean {
    const key = this.getApiKey();
    if (!key) return false;
    try {
      const parsed = new URL(this.getBaseUrl());
      return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !isDisallowedHost(parsed);
    } catch {
      return false;
    }
  }

  getStatus(enabled: boolean): ProviderHealthStatus {
    if (!enabled) return 'DISABLED';
    if (!this.isConfigured() || this.diagnostics.lastError) return 'OFFLINE';
    const ts = this.diagnostics.lastSourceTimestamp || this.diagnostics.lastFetchAt;
    if (!ts) return 'OFFLINE';
    const ageMs = Date.now() - Date.parse(ts);
    if (Number.isNaN(ageMs) || ageMs > 15 * 60 * 1000) return 'STALE';
    return 'ONLINE';
  }

  getDiagnostics(): EzRateDiagnostics {
    return {
      ...this.diagnostics,
      baseUrl: this.getBaseUrl(),
      keyConfigured: this.isConfigured(),
      quotesMap: {...this.diagnostics.quotesMap},
    };
  }

  async fetchLatestPrices(): Promise<ProviderFetchResult> {
    const fetchedAt = new Date().toISOString();
    const baseUrl = this.getBaseUrl();
    const apiKey = this.getApiKey();

    this.diagnostics.baseUrl = baseUrl;
    this.diagnostics.keyConfigured = this.isConfigured();

    if (!apiKey) {
      const err = 'EZRATE_API_KEY_NOT_CONFIGURED';
      this.diagnostics.lastError = 'کلید EZRATE_API_KEY در متغیرهای محیطی سرور تنظیم نشده است.';
      return {
        providerId: this.id,
        providerLabel: this.label,
        quotes: [],
        fetchedAt,
        httpStatus: 0,
        error: err,
      };
    }

    let parsedBase: URL;
    try {
      parsedBase = new URL(baseUrl);
      if ((parsedBase.protocol !== 'https:' && parsedBase.protocol !== 'http:') || isDisallowedHost(parsedBase)) {
        throw new Error('DISALLOWED_URL');
      }
    } catch {
      this.diagnostics.lastError = 'آدرس پایه EZRate معتبر یا مجاز نیست.';
      return {
        providerId: this.id,
        providerLabel: this.label,
        quotes: [],
        fetchedAt,
        httpStatus: 400,
        error: 'INVALID_BASE_URL',
      };
    }

    const endpoint = `${baseUrl}/rates?symbols=g18,mesghal,ounce&quote=irt&lang=fa`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);

    try {
      const res = await fetch(endpoint, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'Accept-Language': 'fa',
          'X-API-Key': apiKey,
          'User-Agent': 'NerkhNama/1.0',
        },
        signal: controller.signal,
      });

      const remDay = Number(res.headers.get('X-RateLimit-Remaining-Day'));
      const remMonth = Number(res.headers.get('X-RateLimit-Remaining-Month'));
      if (Number.isFinite(remDay)) this.diagnostics.remainingDay = remDay;
      if (Number.isFinite(remMonth)) this.diagnostics.remainingMonth = remMonth;

      const json = (await res.json()) as EzRateRatesResponse;

      if (!res.ok) {
        const msg = json?.error?.message || `HTTP_${res.status}`;
        this.diagnostics.lastError = msg;
        return {
          providerId: this.id,
          providerLabel: this.label,
          quotes: [],
          fetchedAt,
          httpStatus: res.status,
          error: msg,
        };
      }

      if (!json || !Array.isArray(json.data)) {
        this.diagnostics.lastError = 'ساختار پاسخ EZRate نامعتبر است.';
        return {
          providerId: this.id,
          providerLabel: this.label,
          quotes: [],
          fetchedAt,
          httpStatus: res.status,
          error: 'INVALID_EZRATE_SCHEMA',
        };
      }

      const freshnessSec =
        typeof json.meta?.freshness_sec === 'number' ? json.meta.freshness_sec : null;
      this.diagnostics.freshnessSec = freshnessSec;

      const quotes: RawProviderQuote[] = [];
      const quotesMap: Partial<Record<AssetType, ProviderComparisonQuote>> = {};
      let newestSourceTs: string | null = normalizeIsoTimestamp(json.meta?.as_of);

      for (const item of json.data) {
        const symbol = typeof item.symbol === 'string' ? item.symbol.toLowerCase() : '';
        const assetType = EZRATE_SYMBOL_MAP[symbol];
        if (!assetType) continue;

        const sourceTimestamp =
          normalizeIsoTimestamp(item.updated_at) ?? normalizeIsoTimestamp(json.meta?.as_of);
        if (sourceTimestamp && (!newestSourceTs || sourceTimestamp > newestSourceTs)) {
          newestSourceTs = sourceTimestamp;
        }

        if (assetType === 'xau') {
          const usdPrice = toFiniteNumber(item.usd);
          if (usdPrice === null) continue;
          const q: RawProviderQuote = {
            assetType: 'xau',
            buyPrice: null,
            sellPrice: null,
            referencePrice: usdPrice,
            currency: 'USD',
            unit: 'دلار',
            source: this.id,
            sourceTimestamp,
            receivedAt: fetchedAt,
            changePct: toFiniteNumber(item.change_pct),
            spreadPct: null,
            sourcesCount: toFiniteNumber(item.sources),
            method: 'median',
            isStaleFromSource: false,
            hasIndependentBuySell: false,
          };
          quotes.push(q);
          quotesMap.xau = {
            referencePrice: usdPrice,
            buyPrice: null,
            sellPrice: null,
            currency: 'USD',
            changePct: q.changePct,
            sourceTimestamp,
          };
          continue;
        }

        const rawQuoteCurrency = (item.quote || json.meta?.quote || 'IRT').toUpperCase();
        const rialDivisor = rawQuoteCurrency === 'IRR' ? 10 : 1;
        const rawBuy = toFiniteNumber(item.buy);
        const rawSell = toFiniteNumber(item.sell);
        const buyPrice = rawBuy !== null ? Math.round(rawBuy / rialDivisor) : null;
        const sellPrice = rawSell !== null ? Math.round(rawSell / rialDivisor) : null;

        const referencePrice =
          buyPrice !== null && sellPrice !== null
            ? Math.round((buyPrice + sellPrice) / 2)
            : sellPrice ?? buyPrice;

        const hasIndependentBuySell =
          buyPrice !== null &&
          sellPrice !== null &&
          buyPrice > 0 &&
          sellPrice > 0 &&
          buyPrice <= sellPrice;

        const currency = rawQuoteCurrency === 'IRR' || rawQuoteCurrency === 'IRT' ? 'IRT' : rawQuoteCurrency;
        const unitFa = currency === 'IRT' ? 'تومان' : currency;

        const q: RawProviderQuote = {
          assetType,
          buyPrice,
          sellPrice,
          referencePrice,
          currency,
          unit: unitFa,
          source: this.id,
          sourceTimestamp,
          receivedAt: fetchedAt,
          changePct: toFiniteNumber(item.change_pct),
          spreadPct:
            buyPrice !== null && sellPrice !== null && buyPrice > 0
              ? Number((((sellPrice - buyPrice) / buyPrice) * 100).toFixed(3))
              : null,
          sourcesCount: toFiniteNumber(item.sources),
          method: 'median',
          isStaleFromSource: Boolean(item.low_sources),
          hasIndependentBuySell,
        };
        quotes.push(q);
        quotesMap[assetType] = {
          referencePrice,
          buyPrice,
          sellPrice,
          currency,
          changePct: q.changePct,
          sourceTimestamp,
        };
      }

      this.diagnostics.lastFetchAt = fetchedAt;
      this.diagnostics.lastSourceTimestamp = newestSourceTs;
      this.diagnostics.lastError = null;
      this.diagnostics.quotesMap = quotesMap;

      return {
        providerId: this.id,
        providerLabel: this.label,
        quotes,
        fetchedAt,
        httpStatus: res.status,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'EZRATE_FETCH_FAILED';
      this.diagnostics.lastError = msg;
      return {
        providerId: this.id,
        providerLabel: this.label,
        quotes: [],
        fetchedAt,
        httpStatus: 502,
        error: msg,
      };
    } finally {
      clearTimeout(timeout);
    }
  }
}
