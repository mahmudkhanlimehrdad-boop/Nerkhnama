import type {AssetType, RawProviderQuote} from '../types/market.ts';
import type {PriceProvider, ProviderFetchResult, ProviderHistoryResult} from './PriceProvider.ts';

interface NerkhAraRawItem {
  id?: string;
  family?: string;
  name?: {en?: string; fa?: string};
  unit?: string;
  price?: unknown;
  buy_price?: unknown;
  sell_price?: unknown;
  price_irt?: unknown;
  change_pct?: unknown;
  low_24h?: unknown;
  high_24h?: unknown;
  spread_pct?: unknown;
  sources?: unknown;
  method?: unknown;
  as_of?: string | null;
  updated_utc?: string | null;
  stale?: boolean;
}

interface NerkhAraLatestResponse {
  api?: string;
  generated_utc?: string;
  stale?: boolean;
  items?: NerkhAraRawItem[];
}

interface NerkhAraSingleResponse {
  api?: string;
  generated_utc?: string;
  item?: NerkhAraRawItem;
}

interface NerkhAraHistoryResponse {
  id?: string;
  unit?: string;
  points?: Array<[string, number]>;
}

const ASSET_MAP: Record<string, AssetType> = {
  'gold-18k': 'gold_18k',
  'gold-mesghal': 'gold_mesghal',
  xau: 'xau',
};

const REVERSE_ASSET_MAP: Record<AssetType, string> = {
  gold_18k: 'gold-18k',
  gold_mesghal: 'gold-mesghal',
  xau: 'xau',
};

export function normalizeUtcTimestamp(ts: string | null | undefined): string | null {
  if (!ts || typeof ts !== 'string') return null;
  const trimmed = ts.trim();
  if (!trimmed) return null;
  // NerkhAra emits ISO timestamps without Z suffix (e.g. "2026-12-05T17:01:48") representing UTC
  const hasTz = /(Z|[+-]\d{2}:\d{2})$/i.test(trimmed);
  const normalized = hasTz ? trimmed : `${trimmed}Z`;
  const parsed = Date.parse(normalized);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

function mapUnitToPersian(unit: string): string {
  switch (unit.toUpperCase()) {
    case 'IRT':
    case 'TOMAN':
      return 'تومان';
    case 'IRR':
    case 'RIAL':
      return 'ریال';
    case 'USD':
    case 'US DOLLAR':
      return 'دلار';
    default:
      return unit;
  }
}

function toFiniteNumberOrNull(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  return null;
}

function parseItemToQuote(
  item: NerkhAraRawItem,
  receivedAt: string,
  generatedUtc?: string
): RawProviderQuote | null {
  const id = typeof item.id === 'string' ? item.id : '';
  const assetType = ASSET_MAP[id];
  if (!assetType) return null;

  const currency = typeof item.unit === 'string' && item.unit.trim() ? item.unit.trim().toUpperCase() : '';
  const unit = currency ? mapUnitToPersian(currency) : '';

  const referencePrice = toFiniteNumberOrNull(item.price);
  const buyPrice = toFiniteNumberOrNull(item.buy_price);
  const sellPrice = toFiniteNumberOrNull(item.sell_price);

  const hasIndependentBuySell = buyPrice !== null && sellPrice !== null;
  const sourceTimestamp =
    normalizeUtcTimestamp(item.updated_utc) ??
    normalizeUtcTimestamp(item.as_of) ??
    normalizeUtcTimestamp(generatedUtc);

  return {
    assetType,
    buyPrice,
    sellPrice,
    referencePrice,
    currency,
    unit,
    source: 'nerkhara',
    sourceTimestamp,
    receivedAt,
    changePct: toFiniteNumberOrNull(item.change_pct),
    spreadPct: toFiniteNumberOrNull(item.spread_pct),
    sourcesCount: typeof item.sources === 'number' ? item.sources : null,
    method: typeof item.method === 'string' ? item.method : null,
    isStaleFromSource: Boolean(item.stale),
    hasIndependentBuySell,
  };
}

export class NerkhAraProvider implements PriceProvider {
  readonly id = 'nerkhara';
  readonly label = 'Primary Market Feed';
  private readonly baseUrl = 'https://nerkhara.com/api/v1';

  isConfigured(): boolean {
    return true;
  }

  private async fetchJson<T>(url: string): Promise<{status: number; data: T}> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'NerkhNama/1.0',
        },
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`HTTP_${response.status}`);
      }
      const data = (await response.json()) as T;
      return {status: response.status, data};
    } finally {
      clearTimeout(timeout);
    }
  }

  async fetchLatestPrices(): Promise<ProviderFetchResult> {
    const fetchedAt = new Date().toISOString();

    try {
      const {status, data} = await this.fetchJson<NerkhAraLatestResponse>(
        `${this.baseUrl}/latest.json`
      );
      if (!data || !Array.isArray(data.items)) {
        throw new Error('INVALID_RESPONSE_SCHEMA');
      }

      const quotes: RawProviderQuote[] = [];
      for (const item of data.items) {
        const parsed = parseItemToQuote(item, fetchedAt, data.generated_utc);
        if (parsed) quotes.push(parsed);
      }

      // If any target asset was missing from latest.json, attempt individual endpoint fallback
      const missingAssets = (['gold_18k', 'gold_mesghal', 'xau'] as AssetType[]).filter(
        (asset) => !quotes.some((q) => q.assetType === asset)
      );

      for (const asset of missingAssets) {
        try {
          const slug = REVERSE_ASSET_MAP[asset];
          const single = await this.fetchJson<NerkhAraSingleResponse>(
            `${this.baseUrl}/latest/${slug}.json`
          );
          if (single.data?.item) {
            const parsed = parseItemToQuote(single.data.item, fetchedAt, single.data.generated_utc);
            if (parsed) quotes.push(parsed);
          }
        } catch {
          // Partial missing asset handled downstream by ValidationService / PriceService
        }
      }

      return {
        providerId: this.id,
        providerLabel: this.label,
        quotes,
        fetchedAt,
        httpStatus: status,
      };
    } catch (err) {
      // Fallback: try individual endpoints if bulk endpoint failed
      const quotes: RawProviderQuote[] = [];
      let lastHttpStatus = 0;
      let lastError = err instanceof Error ? err.message : 'FETCH_ERROR';

      for (const slug of Object.keys(ASSET_MAP)) {
        try {
          const single = await this.fetchJson<NerkhAraSingleResponse>(
            `${this.baseUrl}/latest/${slug}.json`
          );
          lastHttpStatus = single.status;
          if (single.data?.item) {
            const parsed = parseItemToQuote(single.data.item, fetchedAt, single.data.generated_utc);
            if (parsed) quotes.push(parsed);
          }
        } catch (singleErr) {
          lastError = singleErr instanceof Error ? singleErr.message : lastError;
        }
      }

      if (quotes.length > 0) {
        return {
          providerId: this.id,
          providerLabel: this.label,
          quotes,
          fetchedAt,
          httpStatus: lastHttpStatus || 200,
        };
      }

      return {
        providerId: this.id,
        providerLabel: this.label,
        quotes: [],
        fetchedAt,
        httpStatus: lastHttpStatus || 502,
        error: lastError,
      };
    }
  }

  async fetchDailyHistory(assetType: AssetType): Promise<ProviderHistoryResult | null> {
    const slug = REVERSE_ASSET_MAP[assetType];
    try {
      const {data} = await this.fetchJson<NerkhAraHistoryResponse>(
        `${this.baseUrl}/history/${slug}.json`
      );
      if (!data || !Array.isArray(data.points)) return null;

      const points = data.points
        .filter(
          (pt): pt is [string, number] =>
            Array.isArray(pt) &&
            pt.length >= 2 &&
            typeof pt[0] === 'string' &&
            typeof pt[1] === 'number' &&
            Number.isFinite(pt[1]) &&
            pt[1] > 0
        )
        .map(([dateUtc, price]) => ({dateUtc, price}));

      return {
        assetType,
        unit: typeof data.unit === 'string' ? data.unit : '',
        points,
      };
    } catch {
      return null;
    }
  }
}
