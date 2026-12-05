import type {AssetType, RawProviderQuote} from '../types/market.ts';

export interface ProviderFetchResult {
  providerId: string;
  providerLabel: string;
  quotes: RawProviderQuote[];
  fetchedAt: string;
  httpStatus: number;
  error?: string;
}

export interface ProviderHistoryResult {
  assetType: AssetType;
  unit: string;
  points: Array<{dateUtc: string; price: number}>;
}

export interface PriceProvider {
  readonly id: string;
  readonly label: string;
  isConfigured(): boolean;
  fetchLatestPrices(): Promise<ProviderFetchResult>;
  fetchDailyHistory?(assetType: AssetType): Promise<ProviderHistoryResult | null>;
}
