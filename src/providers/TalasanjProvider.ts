import type {AssetType, RawProviderQuote} from '../types/market.ts';
import type {PriceProvider, ProviderFetchResult} from './PriceProvider.ts';

interface TalasanjApiPriceEntry {
  name_fa?: string;
  price?: unknown;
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
    currency: string;
    changePct: number | null;
    sourceTimestamp: string | null;
  }>;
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

/**
 * TalasanjProvider fetches real-time gold, mesghal, and ounce rates from
 * https://talasanj.info/api/v1/prices (with widget.json fallback)
 * as an auxiliary helper & automatic fallback feed without fabricating any values.
 */
export class TalasanjProvider implements PriceProvider {
  readonly id = 'talasanj';
  readonly label = 'طلاسنج (منبع کمکی)';

  private diagnostics: TalasanjDiagnostics = {
    endpoint: TALASANJ_PRICES_ENDPOINT,
    marketOpen: null,
    lastFetchAt: null,
    lastSourceTimestamp: null,
    lastError: null,
    extraRates: {
      coinFull: null,
      usd: null,
    },
    latestQuotes: [],
  };

  private pricesApiCooldownUntilMs = 0;

  isConfigured(): boolean {
    return true;
  }

  getDiagnostics(): TalasanjDiagnostics {
    return {
      ...this.diagnostics,
      extraRates: {...this.diagnostics.extraRates},
      latestQuotes: [...this.diagnostics.latestQuotes],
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
    const apiKey = (process.env.TALASANJ_API_KEY || '').trim();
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
        if ((res.status === 401 || res.status === 403 || res.status === 429) && !(process.env.TALASANJ_API_KEY || '').trim()) {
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

        const price = toFiniteNumber(entry.price);
        const isUsd = assetType === 'xau' || String(entry.unit || '').toLowerCase() === 'usd';
        const currency = isUsd ? 'USD' : 'IRT';
        const unit = isUsd ? 'دلار' : 'تومان';
        const itemTs = normalizeIsoTimestamp(entry.updated_at) ?? globalSourceTimestamp;

        quotes.push({
          assetType,
          buyPrice: null,
          sellPrice: null,
          referencePrice: price,
          currency,
          unit,
          source: this.id,
          sourceTimestamp: itemTs,
          receivedAt: fetchedAt,
          changePct: toFiniteNumber(entry.change_pct),
          spreadPct: null,
          sourcesCount: toFiniteNumber(entry.sources) ?? 1,
          method: 'talasanj_api_v1',
          isStaleFromSource: false,
          hasIndependentBuySell: false,
        });
      }

      return {
        quotes,
        httpStatus: res.status,
        marketOpen,
        sourceTimestamp: globalSourceTimestamp,
        coinFull: toFiniteNumber(data.prices.coin_full?.price),
        usd: toFiniteNumber(data.prices.usd?.price),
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
        const price = toFiniteNumber(item.price);

        if (key === 'coin_full') {
          coinFull = price;
          continue;
        }
        if (key === 'usd') {
          usd = price;
          continue;
        }

        const assetType = TALASANJ_ASSET_MAP[key];
        if (!assetType) continue;

        const isUsd = assetType === 'xau' || String(item.unit || '').toLowerCase() === 'usd';
        const currency = isUsd ? 'USD' : 'IRT';
        const unit = isUsd ? 'دلار' : 'تومان';

        quotes.push({
          assetType,
          buyPrice: null,
          sellPrice: null,
          referencePrice: price,
          currency,
          unit,
          source: this.id,
          sourceTimestamp,
          receivedAt: fetchedAt,
          changePct: toFiniteNumber(item.change),
          spreadPct: null,
          sourcesCount: 1,
          method: 'talasanj_widget_fallback',
          isStaleFromSource: false,
          hasIndependentBuySell: false,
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

      this.diagnostics = {
        endpoint: usedEndpoint,
        marketOpen: parsed.marketOpen,
        lastFetchAt: fetchedAt,
        lastSourceTimestamp: parsed.sourceTimestamp,
        lastError: null,
        extraRates: {coinFull: parsed.coinFull, usd: parsed.usd},
        latestQuotes: parsed.quotes.map((q) => ({
          assetType: q.assetType,
          price: q.referencePrice,
          currency: q.currency,
          changePct: q.changePct,
          sourceTimestamp: q.sourceTimestamp,
        })),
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
