export type AssetType = 'gold_18k' | 'gold_mesghal' | 'xau';

export type ValidationStatus = 'APPROVED' | 'REVIEW' | 'REJECTED';
export type InspectionStatus = 'PENDING' | 'APPROVED' | 'REVIEW' | 'REJECTED' | 'SKIPPED';

export type PricingMethod = 'percent' | 'fixed';
export type PricingMode = 'api' | 'calculated' | 'hidden';
export type ProviderSourceId = 'talasanj' | 'ezrate' | 'nerkhara';
export type FallbackProviderId = ProviderSourceId | 'none';
export type ProviderHealthStatus = 'ONLINE' | 'STALE' | 'OFFLINE' | 'DISABLED';

export interface MarginApplied {
  method: PricingMethod;
  buyMargin: number;
  sellMargin: number;
}

export interface PricingSettingsConfig {
  buySellEnabled: boolean;
  marginMethod: PricingMethod;
  gold18kBuyMargin: number;
  gold18kSellMargin: number;
  goldMesghalBuyMargin: number;
  goldMesghalSellMargin: number;
  primaryProvider: ProviderSourceId;
  fallbackProvider: FallbackProviderId;
  providerEnabled: Record<ProviderSourceId, boolean>;
  refreshIntervalSeconds: number;
}

export interface RawProviderQuote {
  assetType: AssetType;
  buyPrice: number | null;
  sellPrice: number | null;
  referencePrice: number | null;
  currency: string;
  unit: string;
  source: string;
  sourceTimestamp: string | null;
  receivedAt: string;
  changePct: number | null;
  spreadPct: number | null;
  sourcesCount: number | null;
  method: string | null;
  isStaleFromSource: boolean;
  hasIndependentBuySell: boolean;
  rawPayloadSnippet?: string;
}

export interface PriceRecord {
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
  inspection_status: InspectionStatus;
  change_pct: number | null;
  spread_pct: number | null;
  sources_count: number | null;
  method: string | null;
  validation_notes: string | null;
  is_stale: number;
}

export interface PublicAssetPrice {
  assetType: AssetType;
  titleFa: string;
  subtitleFa: string;
  buyPrice: number | null;
  sellPrice: number | null;
  referencePrice: number;
  hasIndependentBuySell: boolean;
  pricingMode?: PricingMode;
  pricingSource?: string;
  pricingSourceLabel?: string;
  marginApplied?: MarginApplied | null;
  providerStatus?: ProviderHealthStatus;
  isLive?: boolean;
  currency: string;
  unitFa: string;
  changePct: number | null;
  computedChangePct: number | null;
  sourceTimestamp: string;
  receivedAt: string;
  validationStatus: ValidationStatus;
  inspectionStatus: InspectionStatus;
  isStale: boolean;
  ageMinutes: number;
  validationNotes: string | null;
}

export interface ProviderComparisonQuote {
  referencePrice: number | null;
  buyPrice: number | null;
  sellPrice: number | null;
  currency: string;
  changePct: number | null;
  sourceTimestamp: string | null;
}

export interface ProviderComparisonRow {
  providerId: ProviderSourceId;
  labelFa: string;
  enabled: boolean;
  configured: boolean;
  status: ProviderHealthStatus;
  lastFetchAt: string | null;
  lastSourceTimestamp: string | null;
  lastError: string | null;
  quotes: Partial<Record<AssetType, ProviderComparisonQuote>>;
}

export interface SourceSpreadComparison {
  assetType: 'gold_18k' | 'gold_mesghal';
  sourceA: ProviderSourceId;
  sourceB: ProviderSourceId;
  labelA: string;
  labelB: string;
  priceA: number;
  priceB: number;
  diffToman: number;
  diffPct: number;
}

export interface AndroidWidgetPayload {
  gold18k: {
    price: number | null;
    buyPrice?: number | null;
    sellPrice?: number | null;
    pricingMode?: PricingMode;
    unit: string;
    changePct: number | null;
    status: ValidationStatus | null;
  };
  mesghal: {
    price: number | null;
    buyPrice?: number | null;
    sellPrice?: number | null;
    pricingMode?: PricingMode;
    unit: string;
    changePct: number | null;
    status: ValidationStatus | null;
  };
  xau: {
    price: number | null;
    unit: string;
    changePct: number | null;
    status: ValidationStatus | null;
  };
  lastUpdatedUtc: string | null;
  dataTrustStatus: ValidationStatus | 'UNAVAILABLE';
  isStale: boolean;
}

export interface InspectionCheckItem {
  price_type: AssetType;
  status: ValidationStatus;
  issue: string | null;
  explanation: string;
}

export interface InspectionResult {
  id?: number;
  price_id: number | null;
  overall_status: ValidationStatus;
  confidence: number;
  summary: string;
  checks: InspectionCheckItem[];
  anomalies: string[];
  recommendations: string[];
  model_name: string;
  checked_at: string;
}

export interface HistoryPoint {
  timestamp: string;
  price: number;
  buyPrice?: number | null;
  sellPrice?: number | null;
  sourceType: 'live_db' | 'provider_history';
  validationStatus: ValidationStatus;
}

export interface SystemLogEntry {
  id: number;
  service: string;
  level: 'INFO' | 'WARN' | 'ERROR';
  message: string;
  created_at: string;
}

export interface ServiceStatusSummary {
  priceService: {
    status: 'OK' | 'DEGRADED' | 'ERROR';
    lastSuccessfulFetch: string | null;
    lastAttemptAt: string | null;
    lastError: string | null;
    refreshIntervalSeconds: number;
    isFetching: boolean;
    staleWarning: boolean;
  };
  aiService: {
    enabled: boolean;
    available: boolean;
    modelName: string;
    modelVerified: boolean;
    dailyLimit: number;
    dailyUsed: number;
    inspectionIntervalSeconds: number;
    lastInspectionAt: string | null;
    lastError: string | null;
    auxiliaryConfigured?: boolean;
    auxiliaryModelName?: string;
    auxiliaryLastUsedAt?: string | null;
    auxiliaryLastError?: string | null;
  };
  database: {
    connected: boolean;
    approvedCount: number;
    reviewCount: number;
    rejectedCount: number;
  };
}
