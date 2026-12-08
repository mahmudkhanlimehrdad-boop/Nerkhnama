import type {
  AssetType,
  FallbackProviderId,
  MarginApplied,
  PricingMethod,
  PricingMode,
  PricingSettingsConfig,
  ProviderSourceId,
} from '../types/market.ts';

export interface BuySellCalculationInput {
  assetType: AssetType;
  referencePrice: number;
  apiBuyPrice: number | null;
  apiSellPrice: number | null;
  config: PricingSettingsConfig;
}

export interface BuySellCalculationResult {
  buyPrice: number | null;
  sellPrice: number | null;
  pricingMode: PricingMode;
  hasIndependentBuySell: boolean;
  marginApplied: MarginApplied | null;
}

export const PROVIDER_LABELS_FA: Record<ProviderSourceId, string> = {
  talasanj: 'طلاسنج (Talasanj)',
  ezrate: 'ایزی‌ریت (EZRate)',
  nerkhara: 'نرخ‌آرا (NerkhAra)',
};

export function parseNonNegativeNumber(raw: unknown, fallback = 0): number {
  const num = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return num;
}

export function parseProviderSourceId(
  raw: unknown,
  fallback: ProviderSourceId = 'talasanj'
): ProviderSourceId {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'talasanj' || val === 'ezrate' || val === 'nerkhara') {
    return val;
  }
  return fallback;
}

export function parseFallbackProviderId(
  raw: unknown,
  fallback: FallbackProviderId = 'ezrate'
): FallbackProviderId {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'none' || val === 'talasanj' || val === 'ezrate' || val === 'nerkhara') {
    return val;
  }
  return fallback;
}

export function parsePricingConfigFromSettings(settings: Record<string, string>): PricingSettingsConfig {
  const marginMethod: PricingMethod = settings.margin_method === 'percent' ? 'percent' : 'fixed';
  const refreshRaw = Number.parseInt(settings.refresh_interval_seconds || '20', 10);
  const refreshIntervalSeconds =
    Number.isFinite(refreshRaw) && refreshRaw >= 20 && refreshRaw <= 3600 ? refreshRaw : 20;

  return {
    buySellEnabled: settings.buy_sell_enabled !== 'false',
    marginMethod,
    gold18kBuyMargin: parseNonNegativeNumber(settings.gold_18k_buy_margin, 50000),
    gold18kSellMargin: parseNonNegativeNumber(settings.gold_18k_sell_margin, 50000),
    goldMesghalBuyMargin: parseNonNegativeNumber(settings.gold_mesghal_buy_margin, 200000),
    goldMesghalSellMargin: parseNonNegativeNumber(settings.gold_mesghal_sell_margin, 200000),
    primaryProvider: parseProviderSourceId(settings.primary_provider, 'talasanj'),
    fallbackProvider: parseFallbackProviderId(settings.fallback_provider, 'ezrate'),
    providerEnabled: {
      talasanj: settings.provider_talasanj_enabled !== 'false',
      ezrate: settings.provider_ezrate_enabled !== 'false',
      nerkhara: settings.provider_nerkhara_enabled !== 'false',
    },
    refreshIntervalSeconds,
  };
}

/**
 * Deterministic Buy & Sell Pricing Engine:
 * 1. For XAU/USD (global ounce), buy/sell margins are not applied.
 * 2. If buy/sell display is disabled in Admin, hide buy/sell fields cleanly.
 * 3. If the active API supplied valid independent buy & sell prices, prioritize API prices (`api`).
 * 4. Otherwise calculate from reference price using Admin-configured independent margins (`calculated`):
 *    - buyPrice = referencePrice - buyMargin (Toman or %)
 *    - sellPrice = referencePrice + sellMargin (Toman or %)
 */
export function calculateBuySellPrices(input: BuySellCalculationInput): BuySellCalculationResult {
  const {assetType, referencePrice, apiBuyPrice, apiSellPrice, config} = input;

  if (assetType === 'xau' || !config.buySellEnabled) {
    return {
      buyPrice: null,
      sellPrice: null,
      pricingMode: 'hidden',
      hasIndependentBuySell: false,
      marginApplied: null,
    };
  }

  // Priority 1: Use valid independent buy & sell rates provided directly by the API
  if (
    typeof apiBuyPrice === 'number' &&
    typeof apiSellPrice === 'number' &&
    Number.isFinite(apiBuyPrice) &&
    Number.isFinite(apiSellPrice) &&
    apiBuyPrice > 0 &&
    apiSellPrice > 0 &&
    apiBuyPrice <= apiSellPrice
  ) {
    return {
      buyPrice: Math.round(apiBuyPrice),
      sellPrice: Math.round(apiSellPrice),
      pricingMode: 'api',
      hasIndependentBuySell: true,
      marginApplied: null,
    };
  }

  // Fallback when referencePrice is missing or invalid
  if (!Number.isFinite(referencePrice) || referencePrice <= 0) {
    return {
      buyPrice: null,
      sellPrice: null,
      pricingMode: 'calculated',
      hasIndependentBuySell: false,
      marginApplied: null,
    };
  }

  const buyMargin =
    assetType === 'gold_18k' ? config.gold18kBuyMargin : config.goldMesghalBuyMargin;
  const sellMargin =
    assetType === 'gold_18k' ? config.gold18kSellMargin : config.goldMesghalSellMargin;

  const buyDelta =
    config.marginMethod === 'percent' ? referencePrice * (buyMargin / 100) : buyMargin;
  const sellDelta =
    config.marginMethod === 'percent' ? referencePrice * (sellMargin / 100) : sellMargin;

  const computedBuy = Math.max(1, Math.round(referencePrice - buyDelta));
  const computedSell = Math.max(computedBuy, Math.round(referencePrice + sellDelta));

  return {
    buyPrice: computedBuy,
    sellPrice: computedSell,
    pricingMode: 'calculated',
    hasIndependentBuySell: false,
    marginApplied: {
      method: config.marginMethod,
      buyMargin,
      sellMargin,
    },
  };
}
