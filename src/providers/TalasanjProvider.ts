import type {AssetType, ProviderComparisonQuote, ProviderHealthStatus, RawProviderQuote} from '../types/market.ts';
import type {PriceProvider, ProviderFetchResult} from './PriceProvider.ts';

interface TalasanjApiPriceEntry {
  name_fa?: string;
  price?: unknown;
  buy?: unknown;
  sell?: unknown;
  buy_price?: unknown;
  sell_price?: unknown;
  change_pct?: unknown;
  prev_close?: unknown;
  day_low?: unknown;
  day_high?: unknown;
  unit?: string;
  updated_at?: string | null;
  market_open?: boolean;
  sources?: unknown;
}

interface TalasanjPricesApiResponse {
  updated_at?: string;
  market_open?: boolean;
  unit?: string;
  prices?: Record<string, TalasanjApiPriceEntry | undefined>;
}

interface TalasanjWidgetItem {
  k?: string;
  name?: string;
  price?: unknown;
  buy?: unknown;
  sell?: unknown;
  change?: unknown;
  unit?: string;
}

interface TalasanjWidgetResponse {
  t?: number;
  open?: boolean;
  items?: TalasanjWidgetItem[];
}

export interface TalasanjDiagnostics {
  endpoint: string;
  keyConfigured: boolean;
  marketOpen: boolean | null;
  lastFetchAt: string | null;
  lastSourceTimestamp: string | null;
  lastError: string | null;
  extraRates: {
    coinFull: number | null;
    usd: number | null;
  };
  latestQuotes: Array<{
    assetType: AssetType;
    price: number | null;
    buyPrice: number | null;
    sellPrice: number | null;
    currency: string;
    changePct: number | null;
    sourceTimestamp: string | null;
  }>;
  quotesMap: Partial<Record<AssetType, ProviderComparisonQuote>>;
}

const TALASANJ_PRICES_ENDPOINT = 'https://talasanj.info/api/v1/prices';
const TALASANJ_WIDGET_ENDPOINT = 'https://talasanj.info/api/v1/widget.json';

const TALASANJ_ASSET_MAP: Record<string, AssetType> = {
  gram18: 'gold_18k',
  mazaneh: 'gold_mesghal',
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

function normalizeEpochMs(epochMs: unknown): string | null {
  if (typeof epochMs !== 'number' || !Number.isFinite(epochMs) || epochMs <= 0) {
    return null;
  }
  const date = new Date(epochMs);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

function convertToTomanIfRial(val: number | null, rawUnit?: string): number | null {
  if (val === null) return null;
  const u = (rawUnit || '').trim().toLowerCase();
  if (u === 'irr' || u === 'rial' || u === 'ریال') {
    return Math.round(val / 10);
  }
  return val;
}

/**
 * TalasanjProvider fetches real-time gold (gram18), mesghal (mazaneh), and ounce rates from
 * https://talasanj.info/api/v1/prices using server-side TALASANJ_KEY (with widget.json fallback).
 * Domestic prices are always normalized to Iranian Toman (تومان).
 */
export class TalasanjProvider implements PriceProvider {
  readonly id = 'talasanj';
  readonly label = 'طلاسنج (Talasanj)';

  private diagnostics: TalasanjDiagnostics = {
    endpoint: TALASANJ_PRICES_ENDPOINT,
    keyConfigured: false,
    marketOpen: null,
    lastFetchAt: null,
    lastSourceTimestamp: null,
    lastError: null,
    extraRates: {
      coinFull: null,
      usd: null,
    },
    latestQuotes: [],
    quotesMap: {},
  };

  private pricesApiCooldownUntilMs = 0;

  private getApiKey(): string {
    return (process.env.TALASANJ_KEY || process.env.TALASANJ_API_KEY || '').trim();
  }

  isConfigured(): boolean {
    return true;
  }

  hasApiKey(): boolean {
    return Boolean(this.getApiKey());
  }

  getStatus(enabled: boolean): ProviderHealthStatus {
    if (!enabled) return 'DISABLED';
    if (this.diagnostics.lastError) return 'OFFLINE';
    const ts = this.diagnostics.lastSourceTimestamp || this.diagnostics.lastFetchAt;
    if (!ts) return 'OFFLINE';
    const ageMs = Date.now() - Date.parse(ts);
    if (Number.isNaN(ageMs) || ageMs > 10 * 60 * 1000) return 'STALE';
    return 'ONLINE';
  }

  getDiagnostics(): TalasanjDiagnostics {
    return {
      ...this.diagnostics,
      keyConfigured: this.hasApiKey(),
      extraRates: {...this.diagnostics.extraRates},
      latestQuotes: [...this.diagnostics.latestQuotes],
      quotesMap: {...this.diagnostics.quotesMap},
    };
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Cache-Control': 'no-cache',
      Pragma: 'no-cache',
      Referer: 'https://talasanj.info/',
      'User-Agent': 'NerkhNama/1.0',
      'X-Client-Name': 'NerkhNama',
    };
    const appUrl = (process.env.APP_URL || '').trim();
    if (appUrl) {
      headers['X-Client-Url'] = appUrl;
    }
    const apiKey = this.getApiKey();
    if (apiKey) {
      headers['X-API-Key'] = apiKey;
    }
    return headers;
  }

  private async fetchFromPricesApi(fetchedAt: string): Promise<{
    quotes: RawProviderQuote[];
    httpStatus: number;
    marketOpen: boolean | null;
    sourceTimestamp: string | null;
    coinFull: number | null;
    usd: number | null;
  }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(TALASANJ_PRICES_ENDPOINT, {
        method: 'GET',
        cache: 'no-store',
        headers: this.buildHeaders(),
        signal: controller.signal,
      });
      if (!res.ok) {
        if ((res.status === 401 || res.status === 403 || res.status === 429) && !this.getApiKey()) {
          this.pricesApiCooldownUntilMs = Date.now() + 30 * 60 * 1000;
        }
        throw new Error(`HTTP_${res.status}`);
      }
      const data = (await res.json()) as TalasanjPricesApiResponse;
      if (!data || !data.prices || typeof data.prices !== 'object') {
        throw new Error('INVALID_TALASANJ_PRICES_SCHEMA');
      }

      const globalSourceTimestamp = normalizeIsoTimestamp(data.updated_at);
      const marketOpen = typeof data.market_open === 'boolean' ? data.market_open : null;
      const quotes: RawProviderQuote[] = [];

      for (const [key, assetType] of Object.entries(TALASANJ_ASSET_MAP)) {
        const entry = data.prices[key];
        if (!entry) continue;

        const isUsd = assetType === 'xau' || String(entry.unit || '').toLowerCase() === 'usd';
        const rawUnit = entry.unit || data.unit;
        const price = isUsd
          ? toFiniteNumber(entry.price)
          : convertToTomanIfRial(toFiniteNumber(entry.price), rawUnit);
        const buyPrice = isUsd
          ? null
          : convertToTomanIfRial(toFiniteNumber(entry.buy_price ?? entry.buy), rawUnit);
        const sellPrice = isUsd
          ? null
          : convertToTomanIfRial(toFiniteNumber(entry.sell_price ?? entry.sell), rawUnit);

        const hasIndependentBuySell =
          buyPrice !== null &&
          sellPrice !== null &&
          buyPrice > 0 &&
          sellPrice > 0 &&
          buyPrice <= sellPrice;

        const currency = isUsd ? 'USD' : 'IRT';
        const unit = isUsd ? 'دلار' : 'تومان';
        const itemTs = normalizeIsoTimestamp(entry.updated_at) ?? globalSourceTimestamp;

        quotes.push({
          assetType,
          buyPrice: hasIndependentBuySell ? buyPrice : null,
          sellPrice: hasIndependentBuySell ? sellPrice : null,
          referencePrice: price,
          currency,
          unit,
          source: this.id,
          sourceTimestamp: itemTs,
          receivedAt: fetchedAt,
          changePct: toFiniteNumber(entry.change_pct),
          spreadPct:
            hasIndependentBuySell && buyPrice
              ? Number((((sellPrice! - buyPrice) / buyPrice) * 100).toFixed(3))
              : null,
          sourcesCount: toFiniteNumber(entry.sources) ?? 1,
          method: 'talasanj_api_v1',
          isStaleFromSource: false,
          hasIndependentBuySell,
        });
      }

      return {
        quotes,
        httpStatus: res.status,
        marketOpen,
        sourceTimestamp: globalSourceTimestamp,
        coinFull: convertToTomanIfRial(toFiniteNumber(data.prices.coin_full?.price), data.prices.coin_full?.unit || data.unit),
        usd: convertToTomanIfRial(toFiniteNumber(data.prices.usd?.price), data.prices.usd?.unit || data.unit),
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  private async fetchFromWidgetFallback(fetchedAt: string): Promise<{
    quotes: RawProviderQuote[];
    httpStatus: number;
    marketOpen: boolean | null;
    sourceTimestamp: string | null;
    coinFull: number | null;
    usd: number | null;
  }> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10000);
    try {
      const res = await fetch(TALASANJ_WIDGET_ENDPOINT, {
        method: 'GET',
        cache: 'no-store',
        headers: this.buildHeaders(),
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP_${res.status}`);
      }
      const data = (await res.json()) as TalasanjWidgetResponse;
      if (!data || !Array.isArray(data.items)) {
        throw new Error('INVALID_TALASANJ_WIDGET_SCHEMA');
      }

      const sourceTimestamp = normalizeEpochMs(data.t);
      const marketOpen = typeof data.open === 'boolean' ? data.open : null;
      const quotes: RawProviderQuote[] = [];
      let coinFull: number | null = null;
      let usd: number | null = null;

      for (const item of data.items) {
        const key = typeof item.k === 'string' ? item.k : '';
        const rawPrice = toFiniteNumber(item.price);

        if (key === 'coin_full') {
          coinFull = convertToTomanIfRial(rawPrice, item.unit);
          continue;
        }
        if (key === 'usd') {
          usd = convertToTomanIfRial(rawPrice, item.unit);
          continue;
        }

        const assetType = TALASANJ_ASSET_MAP[key];
        if (!assetType) continue;

        const isUsd = assetType === 'xau' || String(item.unit || '').toLowerCase() === 'usd';
        const price = isUsd ? rawPrice : convertToTomanIfRial(rawPrice, item.unit);
        const buyPrice = isUsd ? null : convertToTomanIfRial(toFiniteNumber(item.buy), item.unit);
        const sellPrice = isUsd ? null : convertToTomanIfRial(toFiniteNumber(item.sell), item.unit);
        const hasIndependentBuySell =
          buyPrice !== null &&
          sellPrice !== null &&
          buyPrice > 0 &&
          sellPrice > 0 &&
          buyPrice <= sellPrice;

        const currency = isUsd ? 'USD' : 'IRT';
        const unit = isUsd ? 'دلار' : 'تومان';

        quotes.push({
          assetType,
          buyPrice: hasIndependentBuySell ? buyPrice : null,
          sellPrice: hasIndependentBuySell ? sellPrice : null,
          referencePrice: price,
          currency,
          unit,
          source: this.id,
          sourceTimestamp,
          receivedAt: fetchedAt,
          changePct: toFiniteNumber(item.change),
          spreadPct:
            hasIndependentBuySell && buyPrice
              ? Number((((sellPrice! - buyPrice) / buyPrice) * 100).toFixed(3))
              : null,
          sourcesCount: 1,
          method: 'talasanj_widget_fallback',
          isStaleFromSource: false,
          hasIndependentBuySell,
        });
      }

      return {
        quotes,
        httpStatus: res.status,
        marketOpen,
        sourceTimestamp,
        coinFull,
        usd,
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  async fetchLatestPrices(): Promise<ProviderFetchResult> {
    const fetchedAt = new Date().toISOString();
    const keyConfigured = this.hasApiKey();
    if (keyConfigured) {
      this.pricesApiCooldownUntilMs = 0;
    }

    try {
      let usedEndpoint = TALASANJ_PRICES_ENDPOINT;
      let parsed: Awaited<ReturnType<TalasanjProvider['fetchFromPricesApi']>>;

      if (Date.now() < this.pricesApiCooldownUntilMs) {
        usedEndpoint = TALASANJ_WIDGET_ENDPOINT;
        parsed = await this.fetchFromWidgetFallback(fetchedAt);
      } else {
        try {
          parsed = await this.fetchFromPricesApi(fetchedAt);
        } catch {
          usedEndpoint = TALASANJ_WIDGET_ENDPOINT;
          parsed = await this.fetchFromWidgetFallback(fetchedAt);
        }
      }

      const quotesMap: Partial<Record<AssetType, ProviderComparisonQuote>> = {};
      for (const q of parsed.quotes) {
        quotesMap[q.assetType] = {
          referencePrice: q.referencePrice,
          buyPrice: q.buyPrice,
          sellPrice: q.sellPrice,
          currency: q.currency,
          changePct: q.changePct,
          sourceTimestamp: q.sourceTimestamp,
        };
      }

      this.diagnostics = {
        endpoint: usedEndpoint,
        keyConfigured,
        marketOpen: parsed.marketOpen,
        lastFetchAt: fetchedAt,
        lastSourceTimestamp: parsed.sourceTimestamp,
        lastError: null,
        extraRates: {coinFull: parsed.coinFull, usd: parsed.usd},
        latestQuotes: parsed.quotes.map((q) => ({
          assetType: q.assetType,
          price: q.referencePrice,
          buyPrice: q.buyPrice,
          sellPrice: q.sellPrice,
          currency: q.currency,
          changePct: q.changePct,
          sourceTimestamp: q.sourceTimestamp,
        })),
        quotesMap,
      };

      return {
        providerId: this.id,
        providerLabel: this.label,
        quotes: parsed.quotes,
        fetchedAt,
        httpStatus: parsed.httpStatus,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'TALASANJ_FETCH_FAILED';
      this.diagnostics.keyConfigured = keyConfigured;
      this.diagnostics.lastError = msg;
      return {
        providerId: this.id,
        providerLabel: this.label,
        quotes: [],
        fetchedAt,
        httpStatus: 502,
        error: msg,
      };
    }
  }
}
