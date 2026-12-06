export type AssetType = 'gold_18k' | 'gold_mesghal' | 'xau';

export type ValidationStatus = 'APPROVED' | 'REVIEW' | 'REJECTED';
export type InspectionStatus = 'PENDING' | 'APPROVED' | 'REVIEW' | 'REJECTED' | 'SKIPPED';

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

export interface AndroidWidgetPayload {
  gold18k: {
    price: number | null;
    unit: string;
    changePct: number | null;
    status: ValidationStatus | null;
  };
  mesghal: {
    price: number | null;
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
