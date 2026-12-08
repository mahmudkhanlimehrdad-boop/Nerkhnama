import {
  PROVIDER_LABELS_FA,
  calculateBuySellPrices,
  parsePricingConfigFromSettings,
} from '../src/services/PricingEngine.ts';
import type {
  AssetType,
  FallbackProviderId,
  HistoryPoint,
  InspectionResult,
  PricingSettingsConfig,
  ProviderComparisonRow,
  ProviderHealthStatus,
  ProviderSourceId,
  PublicAssetPrice,
  RawProviderQuote,
  SourceSpreadComparison,
  SystemLogEntry,
  ValidationStatus,
} from '../src/types/market.ts';

interface KVNamespaceLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: {expirationTtl?: number}): Promise<void>;
}

interface AssetsFetcherLike {
  fetch(input: Request | string): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS: AssetsFetcherLike;
  NERKHNAMA_KV?: KVNamespaceLike;
  TALASANJ_KEY?: string;
  TALASANJ_API_KEY?: string;
  EZRATE_API_KEY?: string;
  EZRATE_API_BASE_URL?: string;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
  EXPERIENTIAL_API_KEY?: string;
  EXPERIENTIAL_MODEL?: string;
  ADMIN_PASSWORD?: string;
  SESSION_SECRET?: string;
  APP_URL?: string;
}

interface WorkerCacheState {
  settings: Record<string, string>;
  adminPasswordHash?: {hash: string; salt: string} | null;
  lastSuccessfulFetchAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  approvedPrices: Partial<
    Record<
      AssetType,
      {
        quote: RawProviderQuote;
        previousReferencePrice: number | null;
        validationStatus: ValidationStatus;
        validationNotes: string | null;
        isStale: boolean;
      }
    >
  >;
  providerSnapshots: Record<
    ProviderSourceId,
    {
      lastFetchAt: string | null;
      lastSourceTimestamp: string | null;
      lastError: string | null;
      quotes: RawProviderQuote[];
    }
  >;
  recentRecords: Array<{
    id: number;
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
    inspection_status: ValidationStatus | 'PENDING' | 'SKIPPED';
    change_pct: number | null;
    spread_pct: number | null;
    sources_count: number | null;
    method: string | null;
    validation_notes: string | null;
    is_stale: number;
  }>;
  logs: SystemLogEntry[];
  inspections: InspectionResult[];
}

const DEFAULT_SETTINGS: Record<string, string> = {
  refresh_interval_seconds: '20',
  secondary_interval_seconds: '1800',
  auxiliary_interval_seconds: '20',
  inspection_interval_seconds: '300',
  gemini_enabled: 'true',
  gemini_model: 'gemini-4-hydrogen',
  gemini_daily_limit: '350',
  secondary_provider_url: 'https://api.ezrate.me/v1',
  buy_sell_enabled: 'true',
  margin_method: 'fixed',
  gold_18k_buy_margin: '50000',
  gold_18k_sell_margin: '50000',
  gold_mesghal_buy_margin: '200000',
  gold_mesghal_sell_margin: '200000',
  primary_provider: 'talasanj',
  fallback_provider: 'ezrate',
  provider_talasanj_enabled: 'true',
  provider_ezrate_enabled: 'true',
  provider_nerkhara_enabled: 'true',
};

const ASSET_META: Record<AssetType, {titleFa: string; subtitleFa: string; unitFa: string}> = {
  gold_18k: {titleFa: 'طلای ۱۸ عیار', subtitleFa: 'هر گرم طلای عیار ۷۵۰', unitFa: 'تومان'},
  gold_mesghal: {titleFa: 'مظنه آب‌شده', subtitleFa: 'یک مثقال عیار ۱۷ (۷۰۵)', unitFa: 'تومان'},
  xau: {titleFa: 'انس جهانی طلا', subtitleFa: 'نرخ جهانی XAU/USD (اونس تروا)', unitFa: 'دلار آمریکا'},
};

const TARGET_ASSETS: AssetType[] = ['gold_18k', 'gold_mesghal', 'xau'];
const ALL_PROVIDERS: ProviderSourceId[] = ['talasanj', 'ezrate', 'nerkhara'];
const STALE_THRESHOLD_MS = 10 * 60 * 1000;
const STATE_CACHE_URL = 'https://nerkhnama.internal/state/v1.json';
const KV_STATE_KEY = 'nerkhnama:state:v1';

// In-isolate state fallback (keeps latency ~0ms and persists across requests inside warm Workers)
let isolateState: WorkerCacheState | null = null;
let isolateSessionSecret: string | null = null;

function createInitialState(env: WorkerEnv): WorkerCacheState {
  return {
    settings: {
      ...DEFAULT_SETTINGS,
      gemini_model: env.GEMINI_MODEL || DEFAULT_SETTINGS.gemini_model,
      secondary_provider_url: env.EZRATE_API_BASE_URL || DEFAULT_SETTINGS.secondary_provider_url,
    },
    adminPasswordHash: null,
    lastSuccessfulFetchAt: null,
    lastAttemptAt: null,
    lastError: null,
    approvedPrices: {},
    providerSnapshots: {
      talasanj: {lastFetchAt: null, lastSourceTimestamp: null, lastError: null, quotes: []},
      ezrate: {lastFetchAt: null, lastSourceTimestamp: null, lastError: null, quotes: []},
      nerkhara: {lastFetchAt: null, lastSourceTimestamp: null, lastError: null, quotes: []},
    },
    recentRecords: [],
    logs: [],
    inspections: [],
  };
}

async function loadState(env: WorkerEnv): Promise<WorkerCacheState> {
  if (isolateState) return isolateState;

  if (env.NERKHNAMA_KV) {
    try {
      const raw = await env.NERKHNAMA_KV.get(KV_STATE_KEY);
      if (raw) {
        isolateState = JSON.parse(raw) as WorkerCacheState;
        return isolateState;
      }
    } catch {
      // Fallback to edge cache
    }
  }

  try {
    const cache = (caches as unknown as {default: Cache}).default;
    const cachedRes = await cache.match(STATE_CACHE_URL);
    if (cachedRes) {
      isolateState = (await cachedRes.json()) as WorkerCacheState;
      return isolateState;
    }
  } catch {
    // Fallback to clean state
  }

  isolateState = createInitialState(env);
  return isolateState;
}

async function saveState(env: WorkerEnv, state: WorkerCacheState): Promise<void> {
  isolateState = state;
  const serialized = JSON.stringify(state);

  if (env.NERKHNAMA_KV) {
    try {
      await env.NERKHNAMA_KV.put(KV_STATE_KEY, serialized);
    } catch {
      // Ignore transient KV write error
    }
  }

  try {
    const cache = (caches as unknown as {default: Cache}).default;
    await cache.put(
      STATE_CACHE_URL,
      new Response(serialized, {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'max-age=86400',
        },
      })
    );
  } catch {
    // Ignore cache put errors in dev/preview
  }
}

function appendLog(
  state: WorkerCacheState,
  service: string,
  level: 'INFO' | 'WARN' | 'ERROR',
  message: string
): void {
  const nextId = state.logs.length > 0 ? state.logs[0].id + 1 : 1;
  state.logs.unshift({
    id: nextId,
    service,
    level,
    message: message.slice(0, 500),
    created_at: new Date().toISOString(),
  });
  if (state.logs.length > 60) {
    state.logs = state.logs.slice(0, 60);
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cache-Control': 'no-store',
    },
  });
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim() !== '') {
    const num = Number(val);
    if (Number.isFinite(num)) return num;
  }
  return null;
}

function normalizeIsoTimestamp(ts: string | null | undefined, assumeUtcIfNoTz = false): string | null {
  if (!ts || typeof ts !== 'string') return null;
  const trimmed = ts.trim();
  if (!trimmed) return null;
  const hasTz = /(Z|[+-]\d{2}:\d{2})$/i.test(trimmed);
  const candidate = assumeUtcIfNoTz && !hasTz ? `${trimmed}Z` : trimmed;
  const parsed = Date.parse(candidate);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

function toTomanIfIrr(val: number | null, rawUnit?: string): number | null {
  if (val === null) return null;
  const u = (rawUnit || '').trim().toLowerCase();
  if (u === 'irr' || u === 'rial' || u === 'ریال') {
    return Math.round(val / 10);
  }
  return val;
}

// --- Web Crypto Auth Helpers ---

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fromBase64Url(str: string): Uint8Array {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function getSessionSecret(env: WorkerEnv): string {
  const configured = (env.SESSION_SECRET || '').trim();
  if (configured) return configured;
  if (!isolateSessionSecret) {
    const arr = new Uint8Array(32);
    crypto.getRandomValues(arr);
    isolateSessionSecret = toBase64Url(arr);
  }
  return isolateSessionSecret;
}

async function hashPasswordSha256(password: string, saltHex?: string): Promise<{hash: string; salt: string}> {
  const saltBytes = saltHex
    ? new Uint8Array(saltHex.match(/.{1,2}/g)?.map((b) => parseInt(b, 16)) || [])
    : crypto.getRandomValues(new Uint8Array(16));
  const salt = saltHex || Array.from(saltBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const encoded = new TextEncoder().encode(`${salt}:${password}`);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  const hash = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  return {hash, salt};
}

async function issueAdminToken(env: WorkerEnv): Promise<string> {
  const payloadBytes = new TextEncoder().encode(
    JSON.stringify({
      role: 'admin',
      exp: Date.now() + 12 * 60 * 60 * 1000,
    })
  );
  const payload = toBase64Url(payloadBytes);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(getSessionSecret(env)),
    {name: 'HMAC', hash: 'SHA-256'},
    false,
    ['sign']
  );
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return `${payload}.${toBase64Url(new Uint8Array(sigBuf))}`;
}

async function verifyAdminToken(env: WorkerEnv, token: string): Promise<boolean> {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(getSessionSecret(env)),
    {name: 'HMAC', hash: 'SHA-256'},
    false,
    ['sign']
  );
  const expectedBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const expectedSig = toBase64Url(new Uint8Array(expectedBuf));
  if (!constantTimeEqual(sig, expectedSig)) return false;

  try {
    const decoded = JSON.parse(new TextDecoder().decode(fromBase64Url(payload))) as {
      role?: string;
      exp?: number;
    };
    return decoded.role === 'admin' && typeof decoded.exp === 'number' && Date.now() < decoded.exp;
  } catch {
    return false;
  }
}

async function requireWorkerAdmin(req: Request, env: WorkerEnv): Promise<Response | null> {
  const auth = req.headers.get('Authorization') || '';
  const match = /^Bearer\s+(.+)$/i.exec(auth);
  if (!match || !(await verifyAdminToken(env, match[1]))) {
    return jsonResponse({ok: false, error: 'دسترسی غیرمجاز. لطفاً وارد پنل مدیریت شوید.'}, 401);
  }
  return null;
}

// --- Upstream Price Fetchers ---

async function fetchTalasanj(env: WorkerEnv): Promise<{
  quotes: RawProviderQuote[];
  sourceTimestamp: string | null;
  error: string | null;
}> {
  const fetchedAt = new Date().toISOString();
  const apiKey = (env.TALASANJ_KEY || env.TALASANJ_API_KEY || '').trim();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Cache-Control': 'no-cache',
    Referer: 'https://talasanj.info/',
    'User-Agent': 'NerkhNama-Worker/1.0',
  };
  if (apiKey) headers['X-API-Key'] = apiKey;

  const mapAsset: Record<string, AssetType> = {
    gram18: 'gold_18k',
    mazaneh: 'gold_mesghal',
    ounce: 'xau',
  };

  try {
    const res = await fetch('https://talasanj.info/api/v1/prices', {
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) {
      const data = (await res.json()) as {
        updated_at?: string;
        unit?: string;
        prices?: Record<
          string,
          {
            price?: unknown;
            buy?: unknown;
            sell?: unknown;
            buy_price?: unknown;
            sell_price?: unknown;
            change_pct?: unknown;
            unit?: string;
            updated_at?: string | null;
            sources?: unknown;
          }
        >;
      };
      if (data?.prices) {
        const globalTs = normalizeIsoTimestamp(data.updated_at);
        const quotes: RawProviderQuote[] = [];
        for (const [k, assetType] of Object.entries(mapAsset)) {
          const entry = data.prices[k];
          if (!entry) continue;
          const isUsd = assetType === 'xau' || String(entry.unit || '').toLowerCase() === 'usd';
          const rawUnit = entry.unit || data.unit;
          const ref = isUsd ? toFiniteNumber(entry.price) : toTomanIfIrr(toFiniteNumber(entry.price), rawUnit);
          const buy = isUsd ? null : toTomanIfIrr(toFiniteNumber(entry.buy_price ?? entry.buy), rawUnit);
          const sell = isUsd ? null : toTomanIfIrr(toFiniteNumber(entry.sell_price ?? entry.sell), rawUnit);
          const hasInd = buy !== null && sell !== null && buy > 0 && sell > 0 && buy <= sell;
          quotes.push({
            assetType,
            buyPrice: hasInd ? buy : null,
            sellPrice: hasInd ? sell : null,
            referencePrice: ref,
            currency: isUsd ? 'USD' : 'IRT',
            unit: isUsd ? 'دلار' : 'تومان',
            source: 'talasanj',
            sourceTimestamp: normalizeIsoTimestamp(entry.updated_at) ?? globalTs,
            receivedAt: fetchedAt,
            changePct: toFiniteNumber(entry.change_pct),
            spreadPct: null,
            sourcesCount: toFiniteNumber(entry.sources) ?? 1,
            method: 'talasanj_api_v1',
            isStaleFromSource: false,
            hasIndependentBuySell: hasInd,
          });
        }
        return {quotes, sourceTimestamp: globalTs, error: null};
      }
    }
  } catch {
    // Fall through to widget.json
  }

  try {
    const res = await fetch('https://talasanj.info/api/v1/widget.json', {
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`HTTP_${res.status}`);
    const data = (await res.json()) as {
      t?: number;
      items?: Array<{k?: string; price?: unknown; buy?: unknown; sell?: unknown; change?: unknown; unit?: string}>;
    };
    const ts =
      typeof data.t === 'number' && data.t > 0 ? new Date(data.t).toISOString() : null;
    const quotes: RawProviderQuote[] = [];
    for (const item of data.items || []) {
      const assetType = item.k ? mapAsset[item.k] : undefined;
      if (!assetType) continue;
      const isUsd = assetType === 'xau' || String(item.unit || '').toLowerCase() === 'usd';
      const ref = isUsd ? toFiniteNumber(item.price) : toTomanIfIrr(toFiniteNumber(item.price), item.unit);
      const buy = isUsd ? null : toTomanIfIrr(toFiniteNumber(item.buy), item.unit);
      const sell = isUsd ? null : toTomanIfIrr(toFiniteNumber(item.sell), item.unit);
      const hasInd = buy !== null && sell !== null && buy > 0 && sell > 0 && buy <= sell;
      quotes.push({
        assetType,
        buyPrice: hasInd ? buy : null,
        sellPrice: hasInd ? sell : null,
        referencePrice: ref,
        currency: isUsd ? 'USD' : 'IRT',
        unit: isUsd ? 'دلار' : 'تومان',
        source: 'talasanj',
        sourceTimestamp: ts,
        receivedAt: fetchedAt,
        changePct: toFiniteNumber(item.change),
        spreadPct: null,
        sourcesCount: 1,
        method: 'talasanj_widget_fallback',
        isStaleFromSource: false,
        hasIndependentBuySell: hasInd,
      });
    }
    return {quotes, sourceTimestamp: ts, error: null};
  } catch (err) {
    return {
      quotes: [],
      sourceTimestamp: null,
      error: err instanceof Error ? err.message : 'TALASANJ_FETCH_FAILED',
    };
  }
}

async function fetchEzRate(env: WorkerEnv, customBaseUrl?: string): Promise<{
  quotes: RawProviderQuote[];
  sourceTimestamp: string | null;
  error: string | null;
}> {
  const apiKey = (env.EZRATE_API_KEY || '').trim();
  if (!apiKey) {
    return {quotes: [], sourceTimestamp: null, error: 'EZRATE_API_KEY تنظیم نشده است'};
  }

  const baseUrl = (env.EZRATE_API_BASE_URL || customBaseUrl || 'https://api.ezrate.me/v1')
    .trim()
    .replace(/\/+$/, '');
  const fetchedAt = new Date().toISOString();
  const mapSymbol: Record<string, AssetType> = {
    g18: 'gold_18k',
    mesghal: 'gold_mesghal',
    ounce: 'xau',
  };

  try {
    const res = await fetch(`${baseUrl}/rates?symbols=g18,mesghal,ounce&quote=irt&lang=fa`, {
      headers: {
        Accept: 'application/json',
        'Accept-Language': 'fa',
        'X-API-Key': apiKey,
        'User-Agent': 'NerkhNama-Worker/1.0',
      },
      signal: AbortSignal.timeout(12000),
    });
    const json = (await res.json()) as {
      data?: Array<{
        symbol?: string;
        buy?: unknown;
        sell?: unknown;
        usd?: unknown;
        change_pct?: unknown;
        sources?: unknown;
        low_sources?: boolean;
        updated_at?: string | null;
        quote?: string;
      }>;
      meta?: {as_of?: string; quote?: string};
      error?: {message?: string};
    };

    if (!res.ok || !Array.isArray(json.data)) {
      return {
        quotes: [],
        sourceTimestamp: null,
        error: json?.error?.message || `HTTP_${res.status}`,
      };
    }

    const metaTs = normalizeIsoTimestamp(json.meta?.as_of);
    let newestTs = metaTs;
    const quotes: RawProviderQuote[] = [];

    for (const item of json.data) {
      const sym = (item.symbol || '').toLowerCase();
      const assetType = mapSymbol[sym];
      if (!assetType) continue;
      const ts = normalizeIsoTimestamp(item.updated_at) ?? metaTs;
      if (ts && (!newestTs || ts > newestTs)) newestTs = ts;

      if (assetType === 'xau') {
        const usd = toFiniteNumber(item.usd);
        if (usd === null) continue;
        quotes.push({
          assetType: 'xau',
          buyPrice: null,
          sellPrice: null,
          referencePrice: usd,
          currency: 'USD',
          unit: 'دلار',
          source: 'ezrate',
          sourceTimestamp: ts,
          receivedAt: fetchedAt,
          changePct: toFiniteNumber(item.change_pct),
          spreadPct: null,
          sourcesCount: toFiniteNumber(item.sources),
          method: 'median',
          isStaleFromSource: false,
          hasIndependentBuySell: false,
        });
        continue;
      }

      const rawCurrency = (item.quote || json.meta?.quote || 'IRT').toUpperCase();
      const div = rawCurrency === 'IRR' ? 10 : 1;
      const rawBuy = toFiniteNumber(item.buy);
      const rawSell = toFiniteNumber(item.sell);
      const buyPrice = rawBuy !== null ? Math.round(rawBuy / div) : null;
      const sellPrice = rawSell !== null ? Math.round(rawSell / div) : null;
      const ref =
        buyPrice !== null && sellPrice !== null
          ? Math.round((buyPrice + sellPrice) / 2)
          : sellPrice ?? buyPrice;
      const hasInd =
        buyPrice !== null && sellPrice !== null && buyPrice > 0 && sellPrice > 0 && buyPrice <= sellPrice;

      quotes.push({
        assetType,
        buyPrice,
        sellPrice,
        referencePrice: ref,
        currency: rawCurrency === 'IRR' || rawCurrency === 'IRT' ? 'IRT' : rawCurrency,
        unit: rawCurrency === 'IRR' || rawCurrency === 'IRT' ? 'تومان' : rawCurrency,
        source: 'ezrate',
        sourceTimestamp: ts,
        receivedAt: fetchedAt,
        changePct: toFiniteNumber(item.change_pct),
        spreadPct:
          hasInd && buyPrice ? Number((((sellPrice! - buyPrice) / buyPrice) * 100).toFixed(3)) : null,
        sourcesCount: toFiniteNumber(item.sources),
        method: 'median',
        isStaleFromSource: Boolean(item.low_sources),
        hasIndependentBuySell: hasInd,
      });
    }

    return {quotes, sourceTimestamp: newestTs, error: null};
  } catch (err) {
    return {
      quotes: [],
      sourceTimestamp: null,
      error: err instanceof Error ? err.message : 'EZRATE_FETCH_FAILED',
    };
  }
}

async function fetchNerkhAra(): Promise<{
  quotes: RawProviderQuote[];
  sourceTimestamp: string | null;
  error: string | null;
}> {
  const fetchedAt = new Date().toISOString();
  const assetMap: Record<string, AssetType> = {
    'gold-18k': 'gold_18k',
    'gold-mesghal': 'gold_mesghal',
    xau: 'xau',
  };

  try {
    const res = await fetch('https://nerkhara.com/api/v1/latest.json', {
      headers: {Accept: 'application/json', 'User-Agent': 'NerkhNama-Worker/1.0'},
      signal: AbortSignal.timeout(12000),
    });
    if (!res.ok) throw new Error(`HTTP_${res.status}`);
    const data = (await res.json()) as {
      generated_utc?: string;
      items?: Array<{
        id?: string;
        unit?: string;
        price?: unknown;
        buy_price?: unknown;
        sell_price?: unknown;
        change_pct?: unknown;
        sources?: unknown;
        method?: string;
        as_of?: string | null;
        updated_utc?: string | null;
        stale?: boolean;
      }>;
    };
    if (!Array.isArray(data.items)) throw new Error('INVALID_NERKHARA_SCHEMA');

    const quotes: RawProviderQuote[] = [];
    let newestTs: string | null = null;
    for (const item of data.items) {
      const assetType = item.id ? assetMap[item.id] : undefined;
      if (!assetType) continue;
      const rawUnit = (item.unit || '').toUpperCase();
      const isIrr = assetType !== 'xau' && (rawUnit === 'IRR' || rawUnit === 'RIAL');
      const div = isIrr ? 10 : 1;
      const refRaw = toFiniteNumber(item.price);
      const buyRaw = toFiniteNumber(item.buy_price);
      const sellRaw = toFiniteNumber(item.sell_price);
      const ref = refRaw !== null ? (isIrr ? Math.round(refRaw / div) : refRaw) : null;
      const buy = buyRaw !== null ? (isIrr ? Math.round(buyRaw / div) : buyRaw) : null;
      const sell = sellRaw !== null ? (isIrr ? Math.round(sellRaw / div) : sellRaw) : null;
      const hasInd = buy !== null && sell !== null && buy > 0 && sell > 0 && buy <= sell;
      const ts =
        normalizeIsoTimestamp(item.updated_utc, true) ??
        normalizeIsoTimestamp(item.as_of, true) ??
        normalizeIsoTimestamp(data.generated_utc, true);
      if (ts && (!newestTs || ts > newestTs)) newestTs = ts;

      quotes.push({
        assetType,
        buyPrice: hasInd ? buy : null,
        sellPrice: hasInd ? sell : null,
        referencePrice: ref,
        currency: assetType === 'xau' ? 'USD' : 'IRT',
        unit: assetType === 'xau' ? 'دلار' : 'تومان',
        source: 'nerkhara',
        sourceTimestamp: ts,
        receivedAt: fetchedAt,
        changePct: toFiniteNumber(item.change_pct),
        spreadPct: null,
        sourcesCount: toFiniteNumber(item.sources),
        method: typeof item.method === 'string' ? item.method : null,
        isStaleFromSource: Boolean(item.stale),
        hasIndependentBuySell: hasInd,
      });
    }
    return {quotes, sourceTimestamp: newestTs, error: null};
  } catch (err) {
    return {
      quotes: [],
      sourceTimestamp: null,
      error: err instanceof Error ? err.message : 'NERKHARA_FETCH_FAILED',
    };
  }
}

function validateQuote(quote: RawProviderQuote): {
  status: ValidationStatus;
  isStale: boolean;
  notes: string[];
} {
  const notes: string[] = [];
  let status: ValidationStatus = 'APPROVED';
  let isStale = quote.isStaleFromSource;

  if (
    quote.referencePrice === null ||
    !Number.isFinite(quote.referencePrice) ||
    quote.referencePrice <= 0
  ) {
    status = 'REJECTED';
    notes.push('قیمت مرجع نامعتبر یا غیرمثبت است.');
  }

  if (!quote.sourceTimestamp) {
    status = 'REJECTED';
    notes.push('زمان ثبت منبع نامعتبر است.');
  } else {
    const tsMs = Date.parse(quote.sourceTimestamp);
    if (Number.isNaN(tsMs)) {
      status = 'REJECTED';
      notes.push('فرمت زمان نامعتبر است.');
    } else if (Date.now() - tsMs > STALE_THRESHOLD_MS) {
      isStale = true;
      notes.push('داده بیش از ۱۰ دقیقه قدیمی است.');
    }
  }

  if (quote.buyPrice !== null && quote.sellPrice !== null && quote.buyPrice > quote.sellPrice) {
    if (status !== 'REJECTED') status = 'REVIEW';
    notes.push('قیمت خرید از قیمت فروش بیشتر است.');
  }

  return {status, isStale, notes};
}

function getPriorityOrder(config: PricingSettingsConfig): ProviderSourceId[] {
  const ordered: ProviderSourceId[] = [];
  const push = (id: ProviderSourceId | 'none') => {
    if (id === 'none' || !config.providerEnabled[id] || ordered.includes(id)) return;
    ordered.push(id);
  };
  push(config.primaryProvider);
  push(config.fallbackProvider);
  ALL_PROVIDERS.forEach(push);
  return ordered;
}

async function refreshPricesWorker(env: WorkerEnv, force = false): Promise<{
  success: boolean;
  fetchedAt: string;
  insertedCount: number;
  error?: string;
}> {
  const state = await loadState(env);
  const config = parsePricingConfigFromSettings(state.settings);
  const nowMs = Date.now();
  const intervalMs = config.refreshIntervalSeconds * 1000;

  if (
    !force &&
    state.lastSuccessfulFetchAt &&
    nowMs - Date.parse(state.lastSuccessfulFetchAt) < Math.max(15000, intervalMs - 2000) &&
    Object.keys(state.approvedPrices).length >= 2
  ) {
    return {
      success: true,
      fetchedAt: state.lastSuccessfulFetchAt,
      insertedCount: 0,
    };
  }

  state.lastAttemptAt = new Date().toISOString();
  const priorityOrder = getPriorityOrder(config);
  if (priorityOrder.length === 0) {
    state.lastError = 'هیچ منبع قیمتی در پنل مدیریت فعال نیست.';
    appendLog(state, 'price_provider', 'WARN', state.lastError);
    await saveState(env, state);
    return {success: false, fetchedAt: state.lastAttemptAt, insertedCount: 0, error: state.lastError};
  }

  const fetches = await Promise.all(
    priorityOrder.map(async (pid) => {
      if (pid === 'talasanj') return {pid, res: await fetchTalasanj(env)};
      if (pid === 'ezrate') {
        return {pid, res: await fetchEzRate(env, state.settings.secondary_provider_url)};
      }
      return {pid, res: await fetchNerkhAra()};
    })
  );

  for (const {pid, res} of fetches) {
    state.providerSnapshots[pid] = {
      lastFetchAt: new Date().toISOString(),
      lastSourceTimestamp: res.sourceTimestamp || state.providerSnapshots[pid].lastSourceTimestamp,
      lastError: res.error,
      quotes: res.quotes.length > 0 ? res.quotes : state.providerSnapshots[pid].quotes,
    };
  }

  let insertedCount = 0;
  for (const assetType of TARGET_ASSETS) {
    let selectedQuote: RawProviderQuote | null = null;
    let selectedOutcome: ReturnType<typeof validateQuote> | null = null;

    for (const pid of priorityOrder) {
      const snap = state.providerSnapshots[pid];
      if (snap.lastError && pid === config.primaryProvider) continue;
      const q = snap.quotes.find((item) => item.assetType === assetType);
      if (!q) continue;
      const outcome = validateQuote(q);
      if (outcome.status === 'REJECTED') continue;
      selectedQuote = q;
      selectedOutcome = outcome;
      break;
    }

    if (!selectedQuote || !selectedOutcome || !selectedQuote.referencePrice) continue;

    const prevEntry = state.approvedPrices[assetType];
    const prevRef =
      prevEntry && prevEntry.quote.referencePrice && prevEntry.quote.referencePrice !== selectedQuote.referencePrice
        ? prevEntry.quote.referencePrice
        : prevEntry?.previousReferencePrice ?? null;

    const changed =
      !prevEntry ||
      prevEntry.quote.referencePrice !== selectedQuote.referencePrice ||
      prevEntry.quote.sourceTimestamp !== selectedQuote.sourceTimestamp ||
      prevEntry.quote.source !== selectedQuote.source;

    if (changed) insertedCount++;

    state.approvedPrices[assetType] = {
      quote: selectedQuote,
      previousReferencePrice: prevRef,
      validationStatus: selectedOutcome.status,
      validationNotes: selectedOutcome.notes.join(' | ') || null,
      isStale: selectedOutcome.isStale,
    };

    if (changed) {
      const nextId = state.recentRecords.length > 0 ? state.recentRecords[0].id + 1 : 1;
      state.recentRecords.unshift({
        id: nextId,
        asset_type: selectedQuote.assetType,
        buy_price: selectedQuote.buyPrice,
        sell_price: selectedQuote.sellPrice,
        reference_price: selectedQuote.referencePrice,
        currency: selectedQuote.currency,
        unit: selectedQuote.unit,
        source: selectedQuote.source,
        source_timestamp: selectedQuote.sourceTimestamp || selectedQuote.receivedAt,
        received_at: selectedQuote.receivedAt,
        validation_status: selectedOutcome.status,
        inspection_status: 'PENDING',
        change_pct: selectedQuote.changePct,
        spread_pct: selectedQuote.spreadPct,
        sources_count: selectedQuote.sourcesCount,
        method: selectedQuote.method,
        validation_notes: selectedOutcome.notes.join(' | ') || null,
        is_stale: selectedOutcome.isStale ? 1 : 0,
      });
      if (state.recentRecords.length > 50) {
        state.recentRecords = state.recentRecords.slice(0, 50);
      }
    }
  }

  const anyFresh = fetches.some((f) => f.res.quotes.length > 0);
  if (anyFresh) {
    state.lastSuccessfulFetchAt = new Date().toISOString();
    state.lastError = null;
    appendLog(state, 'price_provider', 'INFO', `بروزرسانی نرخ‌ها انجام شد (${insertedCount} تغییر جدید).`);
  } else {
    state.lastError = 'دریافت از منابع فعال قیمت ناموفق بود؛ آخرین نرخ‌های معتبر حفظ شدند.';
    appendLog(state, 'price_provider', 'WARN', state.lastError);
  }

  await saveState(env, state);
  return {
    success: anyFresh,
    fetchedAt: state.lastSuccessfulFetchAt || new Date().toISOString(),
    insertedCount,
    error: state.lastError || undefined,
  };
}

function buildPublicPricesResponse(state: WorkerCacheState) {
  const config = parsePricingConfigFromSettings(state.settings);
  const nowMs = Date.now();
  const assets: Record<AssetType, PublicAssetPrice | null> = {
    gold_18k: null,
    gold_mesghal: null,
    xau: null,
  };

  let anyStale = false;
  let newestTs: string | null = null;

  for (const assetType of TARGET_ASSETS) {
    const entry = state.approvedPrices[assetType];
    if (!entry) continue;

    const q = entry.quote;
    const refPrice = q.referencePrice;
    if (refPrice === null || !Number.isFinite(refPrice) || refPrice <= 0) continue;

    const sourceTs = q.sourceTimestamp || q.receivedAt;
    const tsMs = Date.parse(sourceTs);
    const ageMs = Number.isNaN(tsMs) ? STALE_THRESHOLD_MS + 1 : Math.max(0, nowMs - tsMs);
    const isStale = ageMs > STALE_THRESHOLD_MS || entry.isStale;
    if (isStale) anyStale = true;
    if (!newestTs || sourceTs > newestTs) newestTs = sourceTs;

    const sourceId = (q.source as ProviderSourceId) || config.primaryProvider;
    const snap = state.providerSnapshots[sourceId];
    const providerStatus: ProviderHealthStatus = !config.providerEnabled[sourceId]
      ? 'DISABLED'
      : snap?.lastError
        ? 'OFFLINE'
        : isStale
          ? 'STALE'
          : 'ONLINE';

    const calc = calculateBuySellPrices({
      assetType,
      referencePrice: refPrice,
      apiBuyPrice: q.buyPrice,
      apiSellPrice: q.sellPrice,
      config,
    });

    const computedChangePct =
      entry.previousReferencePrice && entry.previousReferencePrice > 0
        ? Number(
            (
              ((refPrice - entry.previousReferencePrice) / entry.previousReferencePrice) *
              100
            ).toFixed(2)
          )
        : null;

    const meta = ASSET_META[assetType];
    assets[assetType] = {
      assetType,
      titleFa: meta.titleFa,
      subtitleFa: meta.subtitleFa,
      buyPrice: calc.buyPrice,
      sellPrice: calc.sellPrice,
      referencePrice: refPrice,
      hasIndependentBuySell: calc.hasIndependentBuySell,
      pricingMode: calc.pricingMode,
      pricingSource: q.source,
      pricingSourceLabel: ALL_PROVIDERS.includes(sourceId) ? PROVIDER_LABELS_FA[sourceId] : q.source,
      marginApplied: calc.marginApplied,
      providerStatus,
      isLive: !isStale && state.lastError === null && providerStatus === 'ONLINE',
      currency: q.currency,
      unitFa: q.unit || meta.unitFa,
      changePct: q.changePct,
      computedChangePct,
      sourceTimestamp: sourceTs,
      receivedAt: q.receivedAt,
      validationStatus: entry.validationStatus,
      inspectionStatus: entry.validationStatus === 'APPROVED' ? 'APPROVED' : 'REVIEW',
      isStale,
      ageMinutes: Math.floor(ageMs / 60000),
      validationNotes: entry.validationNotes,
    };
  }

  return {
    ok: true,
    timezone: 'Asia/Tehran',
    assets,
    staleWarning: anyStale,
    lastSuccessfulFetch: state.lastSuccessfulFetchAt,
    serviceAvailable: state.lastError === null,
    error: state.lastError,
    pricingConfig: config,
    widget: {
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
      dataTrustStatus: assets.gold_18k || assets.gold_mesghal || assets.xau ? 'APPROVED' : 'UNAVAILABLE',
      isStale: anyStale,
    },
  };
}

function buildProviderComparison(state: WorkerCacheState, env: WorkerEnv) {
  const config = parsePricingConfigFromSettings(state.settings);
  const providers: ProviderComparisonRow[] = ALL_PROVIDERS.map((pid) => {
    const snap = state.providerSnapshots[pid];
    const enabled = config.providerEnabled[pid];
    const configured =
      pid === 'talasanj'
        ? Boolean((env.TALASANJ_KEY || env.TALASANJ_API_KEY || '').trim())
        : pid === 'ezrate'
          ? Boolean((env.EZRATE_API_KEY || '').trim())
          : true;

    const ts = snap.lastSourceTimestamp || snap.lastFetchAt;
    const status: ProviderHealthStatus = !enabled
      ? 'DISABLED'
      : snap.lastError || !ts
        ? 'OFFLINE'
        : Date.now() - Date.parse(ts) > STALE_THRESHOLD_MS
          ? 'STALE'
          : 'ONLINE';

    const quotes: ProviderComparisonRow['quotes'] = {};
    for (const q of snap.quotes) {
      quotes[q.assetType] = {
        referencePrice: q.referencePrice,
        buyPrice: q.buyPrice,
        sellPrice: q.sellPrice,
        currency: q.currency,
        changePct: q.changePct,
        sourceTimestamp: q.sourceTimestamp,
      };
    }

    return {
      providerId: pid,
      labelFa: PROVIDER_LABELS_FA[pid],
      enabled,
      configured,
      status,
      lastFetchAt: snap.lastFetchAt,
      lastSourceTimestamp: snap.lastSourceTimestamp,
      lastError: snap.lastError,
      quotes,
    };
  });

  const spreads: SourceSpreadComparison[] = [];
  for (const assetType of ['gold_18k', 'gold_mesghal'] as const) {
    for (let i = 0; i < providers.length; i++) {
      for (let j = i + 1; j < providers.length; j++) {
        const a = providers[i];
        const b = providers[j];
        const qa = a.quotes[assetType];
        const qb = b.quotes[assetType];
        if (qa?.referencePrice && qb?.referencePrice && qa.currency === qb.currency) {
          const diffToman = Math.round(qa.referencePrice - qb.referencePrice);
          const diffPct = Number(
            ((Math.abs(diffToman) / Math.min(qa.referencePrice, qb.referencePrice)) * 100).toFixed(2)
          );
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
}

async function askWorkerAi(
  env: WorkerEnv,
  state: WorkerCacheState,
  question: string
): Promise<{answer: string; modelUsed: string; error?: string}> {
  const publicSnapshot = buildPublicPricesResponse(state);
  const systemContext =
    'تو دستیار فنی و شفاف نرخ‌نما هستی. فقط بر اساس اعداد موجود در وضعیت زیر پاسخ بده و هرگز قیمت یا درصد جدید نساز:\n' +
    JSON.stringify({
      assets: publicSnapshot.assets,
      lastSuccessfulFetch: publicSnapshot.lastSuccessfulFetch,
      pricingConfig: publicSnapshot.pricingConfig,
    });

  const geminiKey = (env.GEMINI_API_KEY || '').trim();
  const geminiModel = state.settings.gemini_model || env.GEMINI_MODEL || 'gemini-4-hydrogen';

  if (geminiKey) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(geminiModel)}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({
            systemInstruction: {parts: [{text: systemContext}]},
            contents: [{role: 'user', parts: [{text: question}]}],
            generationConfig: {temperature: 0.2},
          }),
          signal: AbortSignal.timeout(15000),
        }
      );
      if (res.ok) {
        const json = (await res.json()) as {
          candidates?: Array<{content?: {parts?: Array<{text?: string}>}}>;
        };
        const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (text) return {answer: text, modelUsed: geminiModel};
      }
    } catch {
      // Fallback to Experiential
    }
  }

  const auxKey = (env.EXPERIENTIAL_API_KEY || '').trim();
  const auxModel = env.EXPERIENTIAL_MODEL || 'experiential-small-model';
  if (auxKey) {
    try {
      const res = await fetch('https://api.experientiallabs.ai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${auxKey}`,
        },
        body: JSON.stringify({
          model: auxModel,
          temperature: 0.2,
          messages: [
            {role: 'system', content: systemContext},
            {role: 'user', content: question},
          ],
        }),
        signal: AbortSignal.timeout(15000),
      });
      if (res.ok) {
        const json = (await res.json()) as {
          choices?: Array<{message?: {content?: string}}>;
        };
        const text = json.choices?.[0]?.message?.content?.trim();
        if (text) return {answer: text, modelUsed: auxModel};
      }
    } catch {
      // Fall through
    }
  }

  return {
    answer: 'سرویس هوش مصنوعی در حال حاضر در دسترس نیست؛ می‌توانید قیمت‌های تاییدشده را مستقیماً در صفحه اصلی مشاهده کنید.',
    modelUsed: geminiModel,
    error: 'AI_UNAVAILABLE',
  };
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);
    const {pathname, searchParams} = url;

    if (!pathname.startsWith('/api/')) {
      return env.ASSETS.fetch(request);
    }

    const state = await loadState(env);

    // --- Public Prices Endpoints ---
    if (pathname === '/api/prices/latest' && request.method === 'GET') {
      await refreshPricesWorker(env, false);
      return jsonResponse(buildPublicPricesResponse(state));
    }

    if (pathname === '/api/prices/refresh' && request.method === 'POST') {
      const result = await refreshPricesWorker(env, true);
      const latest = buildPublicPricesResponse(state);
      return jsonResponse({
        ok: result.success,
        fetchResult: result,
        assets: latest.assets,
        staleWarning: latest.staleWarning,
        lastSuccessfulFetch: latest.lastSuccessfulFetch,
        widget: latest.widget,
      });
    }

    if (pathname === '/api/prices/status' && request.method === 'GET') {
      const latest = buildPublicPricesResponse(state);
      return jsonResponse({
        ok: true,
        status: state.lastError ? 'DEGRADED' : 'OK',
        isFetching: false,
        lastSuccessfulFetch: latest.lastSuccessfulFetch,
        lastAttemptAt: state.lastAttemptAt,
        lastError: state.lastError,
        refreshIntervalSeconds: latest.pricingConfig.refreshIntervalSeconds,
        staleWarning: latest.staleWarning,
      });
    }

    if (pathname === '/api/prices/history' && request.method === 'GET') {
      const asset = (searchParams.get('asset') || 'gold_18k') as AssetType;
      const range = searchParams.get('range') || '24h';
      const slugMap: Record<AssetType, string> = {
        gold_18k: 'gold-18k',
        gold_mesghal: 'gold-mesghal',
        xau: 'xau',
      };
      const slug = slugMap[asset] || 'gold-18k';

      const points: HistoryPoint[] = [];
      if (range !== '24h') {
        try {
          const histRes = await fetch(`https://nerkhara.com/api/v1/history/${slug}.json`, {
            signal: AbortSignal.timeout(10000),
          });
          if (histRes.ok) {
            const histJson = (await histRes.json()) as {points?: Array<[string, number]>};
            const days = range === '7d' ? 7 : 30;
            const cutoffMs = Date.now() - days * 24 * 3600 * 1000;
            for (const pt of histJson.points || []) {
              if (!Array.isArray(pt) || pt.length < 2) continue;
              const ts = `${pt[0]}T12:00:00.000Z`;
              if (Date.parse(ts) >= cutoffMs && Number.isFinite(pt[1]) && pt[1] > 0) {
                points.push({
                  timestamp: ts,
                  price: pt[1],
                  buyPrice: null,
                  sellPrice: null,
                  sourceType: 'provider_history',
                  validationStatus: 'APPROVED',
                });
              }
            }
          }
        } catch {
          // Keep live points
        }
      }

      for (const rec of [...state.recentRecords].reverse()) {
        if (rec.asset_type === asset && rec.validation_status === 'APPROVED') {
          points.push({
            timestamp: rec.source_timestamp,
            price: rec.reference_price,
            buyPrice: rec.buy_price,
            sellPrice: rec.sell_price,
            sourceType: 'live_db',
            validationStatus: rec.validation_status,
          });
        }
      }

      return jsonResponse({
        ok: true,
        assetType: asset,
        range,
        points,
        hasEnoughData: points.length >= 2,
        message: points.length < 2 ? 'اطلاعات تاریخی کافی موجود نیست' : undefined,
      });
    }

    // --- Admin Auth Endpoints ---
    if (pathname === '/api/admin/auth/status' && request.method === 'GET') {
      const envConfigured = Boolean((env.ADMIN_PASSWORD || '').trim());
      const claimed = Boolean(state.adminPasswordHash);
      return jsonResponse({ok: true, envConfigured, claimed, needsSetup: !envConfigured && !claimed});
    }

    if (pathname === '/api/admin/auth/setup' && request.method === 'POST') {
      const envConfigured = Boolean((env.ADMIN_PASSWORD || '').trim());
      if (envConfigured || state.adminPasswordHash) {
        return jsonResponse({ok: false, error: 'رمز عبور مدیر قبلاً تنظیم شده است.'}, 409);
      }
      const body = (await request.json().catch(() => ({}))) as {password?: string};
      const pwd = typeof body.password === 'string' ? body.password : '';
      if (pwd.length < 8 || pwd.length > 128) {
        return jsonResponse({ok: false, error: 'رمز عبور باید بین ۸ تا ۱۲۸ کاراکتر باشد.'}, 400);
      }
      state.adminPasswordHash = await hashPasswordSha256(pwd);
      await saveState(env, state);
      return jsonResponse({ok: true, token: await issueAdminToken(env)});
    }

    if (pathname === '/api/admin/auth/login' && request.method === 'POST') {
      const envPwd = (env.ADMIN_PASSWORD || '').trim();
      if (!envPwd && !state.adminPasswordHash) {
        return jsonResponse({ok: false, needsSetup: true, error: 'ابتدا رمز عبور مدیر را تنظیم کنید.'}, 400);
      }
      const body = (await request.json().catch(() => ({}))) as {password?: string};
      const candidate = typeof body.password === 'string' ? body.password : '';
      let valid = false;
      if (envPwd) {
        valid = constantTimeEqual(candidate, envPwd);
      } else if (state.adminPasswordHash) {
        const {hash} = await hashPasswordSha256(candidate, state.adminPasswordHash.salt);
        valid = constantTimeEqual(hash, state.adminPasswordHash.hash);
      }
      if (!valid) {
        return jsonResponse({ok: false, error: 'رمز عبور نامعتبر است.'}, 401);
      }
      return jsonResponse({ok: true, token: await issueAdminToken(env)});
    }

    // --- Public AI Chat ---
    if (pathname === '/api/ai/chat' && request.method === 'POST') {
      const body = (await request.json().catch(() => ({}))) as {question?: string};
      const question = typeof body.question === 'string' ? body.question.trim() : '';
      if (!question) {
        return jsonResponse({ok: false, error: 'متن پرسش نمی‌تواند خالی باشد.'}, 400);
      }
      const reply = await askWorkerAi(env, state, question);
      return jsonResponse({ok: !reply.error, ...reply});
    }

    // --- Protected Admin Endpoints ---
    const authFail = await requireWorkerAdmin(request, env);
    if (authFail) return authFail;

    if (pathname === '/api/admin/overview' && request.method === 'GET') {
      const config = parsePricingConfigFromSettings(state.settings);
      const comparison = buildProviderComparison(state, env);
      return jsonResponse({
        ok: true,
        pricingConfig: config,
        providers: {
          primary: {id: config.primaryProvider, labelFa: PROVIDER_LABELS_FA[config.primaryProvider], configured: true},
          fallback: {
            id: config.fallbackProvider,
            labelFa: config.fallbackProvider === 'none' ? 'غیرفعال' : PROVIDER_LABELS_FA[config.fallbackProvider],
          },
          auxiliary: {
            id: 'talasanj',
            configured: true,
            keyConfigured: Boolean((env.TALASANJ_KEY || env.TALASANJ_API_KEY || '').trim()),
            lastFetchAt: state.providerSnapshots.talasanj.lastFetchAt,
            lastSourceTimestamp: state.providerSnapshots.talasanj.lastSourceTimestamp,
            lastError: state.providerSnapshots.talasanj.lastError,
          },
          secondary: {
            id: 'ezrate',
            configured: Boolean((env.EZRATE_API_KEY || '').trim()),
            keyConfigured: Boolean((env.EZRATE_API_KEY || '').trim()),
            baseUrl: env.EZRATE_API_BASE_URL || state.settings.secondary_provider_url,
            lastFetchAt: state.providerSnapshots.ezrate.lastFetchAt,
            lastError: state.providerSnapshots.ezrate.lastError,
          },
          comparison,
        },
        priceService: {
          lastSuccessfulFetch: state.lastSuccessfulFetchAt,
          lastAttemptAt: state.lastAttemptAt,
          lastError: state.lastError,
          isFetching: false,
          refreshIntervalSeconds: config.refreshIntervalSeconds,
        },
        aiService: {
          enabled: state.settings.gemini_enabled !== 'false',
          keyConfigured: Boolean((env.GEMINI_API_KEY || '').trim()),
          modelName: state.settings.gemini_model || env.GEMINI_MODEL || 'gemini-4-hydrogen',
          allowedModels: ['gemini-4-hydrogen', 'gemini-2.5-flash', 'gemini-2.5-pro'],
          modelVerified: Boolean((env.GEMINI_API_KEY || '').trim()),
          dailyLimit: Number(state.settings.gemini_daily_limit || 350),
          dailyUsed: 0,
          inspectionIntervalSeconds: Number(state.settings.inspection_interval_seconds || 300),
          lastError: null,
          auxiliaryConfigured: Boolean((env.EXPERIENTIAL_API_KEY || '').trim()),
          auxiliaryModelName: env.EXPERIENTIAL_MODEL || 'experiential-small-model',
        },
        settings: state.settings,
        counts: {
          approved: state.recentRecords.filter((r) => r.validation_status === 'APPROVED').length,
          review: state.recentRecords.filter((r) => r.validation_status === 'REVIEW').length,
          rejected: state.recentRecords.filter((r) => r.validation_status === 'REJECTED').length,
        },
        recentPrices: state.recentRecords,
        reviewRecords: state.recentRecords.filter((r) => r.validation_status === 'REVIEW'),
        rejectedRecords: state.recentRecords.filter((r) => r.validation_status === 'REJECTED'),
        inspectionHistory: state.inspections,
        logs: state.logs,
      });
    }

    if (pathname === '/api/admin/settings' && request.method === 'PUT') {
      const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
      const validProviders: ProviderSourceId[] = ['talasanj', 'ezrate', 'nerkhara'];

      if (body.buy_sell_enabled !== undefined) {
        state.settings.buy_sell_enabled =
          body.buy_sell_enabled === true || body.buy_sell_enabled === 'true' ? 'true' : 'false';
      }
      if (body.margin_method !== undefined) {
        const m = String(body.margin_method);
        if (m !== 'fixed' && m !== 'percent') {
          return jsonResponse({ok: false, error: 'روش محاسبه حاشیه نامعتبر است.'}, 400);
        }
        state.settings.margin_method = m;
      }

      const maxMargin = state.settings.margin_method === 'percent' ? 50 : 50_000_000;
      for (const k of [
        'gold_18k_buy_margin',
        'gold_18k_sell_margin',
        'gold_mesghal_buy_margin',
        'gold_mesghal_sell_margin',
      ] as const) {
        if (body[k] !== undefined) {
          const v = Number(body[k]);
          if (!Number.isFinite(v) || v < 0 || v > maxMargin) {
            return jsonResponse({ok: false, error: 'مقدار حاشیه خرید/فروش معتبر نیست.'}, 400);
          }
          state.settings[k] = String(
            state.settings.margin_method === 'percent' ? Number(v.toFixed(3)) : Math.round(v)
          );
        }
      }

      if (body.primary_provider !== undefined) {
        const p = String(body.primary_provider).toLowerCase() as ProviderSourceId;
        if (!validProviders.includes(p)) {
          return jsonResponse({ok: false, error: 'منبع اصلی نامعتبر است.'}, 400);
        }
        state.settings.primary_provider = p;
      }

      if (body.fallback_provider !== undefined) {
        const f = String(body.fallback_provider).toLowerCase() as FallbackProviderId;
        if (f !== 'none' && !validProviders.includes(f)) {
          return jsonResponse({ok: false, error: 'منبع جایگزین نامعتبر است.'}, 400);
        }
        state.settings.fallback_provider = f;
      }

      for (const tk of [
        'provider_talasanj_enabled',
        'provider_ezrate_enabled',
        'provider_nerkhara_enabled',
      ] as const) {
        if (body[tk] !== undefined) {
          state.settings[tk] = body[tk] === true || body[tk] === 'true' ? 'true' : 'false';
        }
      }

      if (body.refresh_interval_seconds !== undefined) {
        const sec = Number(body.refresh_interval_seconds);
        if (Number.isFinite(sec) && sec >= 20 && sec <= 3600) {
          state.settings.refresh_interval_seconds = String(Math.round(sec));
        }
      }

      appendLog(state, 'admin', 'INFO', 'تنظیمات قیمت‌گذاری توسط مدیر بروزرسانی شد.');
      await saveState(env, state);
      await refreshPricesWorker(env, true);
      return jsonResponse({
        ok: true,
        settings: state.settings,
        pricingConfig: parsePricingConfigFromSettings(state.settings),
      });
    }

    if (pathname === '/api/admin/actions/fetch' && request.method === 'POST') {
      const result = await refreshPricesWorker(env, true);
      return jsonResponse({ok: result.success, result});
    }

    if (pathname === '/api/system/health' && request.method === 'GET') {
      const latest = buildPublicPricesResponse(state);
      return jsonResponse({
        ok: true,
        serverTimeUtc: new Date().toISOString(),
        timezone: 'Asia/Tehran',
        priceService: {
          status: state.lastError ? 'DEGRADED' : 'OK',
          lastSuccessfulFetch: latest.lastSuccessfulFetch,
          lastAttemptAt: state.lastAttemptAt,
          lastError: state.lastError,
          refreshIntervalSeconds: latest.pricingConfig.refreshIntervalSeconds,
          isFetching: false,
          staleWarning: latest.staleWarning,
        },
        aiService: {
          enabled: state.settings.gemini_enabled !== 'false',
          available: Boolean((env.GEMINI_API_KEY || env.EXPERIENTIAL_API_KEY || '').trim()),
          modelName: state.settings.gemini_model || env.GEMINI_MODEL || 'gemini-4-hydrogen',
          modelVerified: Boolean((env.GEMINI_API_KEY || '').trim()),
          dailyLimit: Number(state.settings.gemini_daily_limit || 350),
          dailyUsed: 0,
          inspectionIntervalSeconds: Number(state.settings.inspection_interval_seconds || 300),
          lastInspectionAt: null,
          lastError: null,
        },
        database: {
          connected: Boolean(env.NERKHNAMA_KV),
          approvedCount: state.recentRecords.filter((r) => r.validation_status === 'APPROVED').length,
          reviewCount: state.recentRecords.filter((r) => r.validation_status === 'REVIEW').length,
          rejectedCount: state.recentRecords.filter((r) => r.validation_status === 'REJECTED').length,
        },
      });
    }

    if (pathname === '/api/ai/status' && request.method === 'GET') {
      return jsonResponse({
        ok: true,
        enabled: state.settings.gemini_enabled !== 'false',
        available: Boolean((env.GEMINI_API_KEY || env.EXPERIENTIAL_API_KEY || '').trim()),
        modelName: state.settings.gemini_model || env.GEMINI_MODEL || 'gemini-4-hydrogen',
        modelVerified: Boolean((env.GEMINI_API_KEY || '').trim()),
        dailyLimit: Number(state.settings.gemini_daily_limit || 350),
        dailyUsed: 0,
        inspectionIntervalSeconds: Number(state.settings.inspection_interval_seconds || 300),
        lastInspectionAt: state.inspections[0]?.checked_at ?? null,
        lastError: null,
        latestInspection: state.inspections[0] ?? null,
        recordCounts: {
          approved: state.recentRecords.filter((r) => r.validation_status === 'APPROVED').length,
          review: state.recentRecords.filter((r) => r.validation_status === 'REVIEW').length,
          rejected: state.recentRecords.filter((r) => r.validation_status === 'REJECTED').length,
        },
      });
    }

    if (pathname === '/api/ai/history' && request.method === 'GET') {
      return jsonResponse({ok: true, items: state.inspections});
    }

    return jsonResponse({ok: false, error: 'مسیر API یافت نشد.'}, 404);
  },

  async scheduled(_event: unknown, env: WorkerEnv): Promise<void> {
    await refreshPricesWorker(env, true);
  },
};
