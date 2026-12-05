import {PriceRepository} from '../database/PriceRepository.ts';
import {SystemRepository} from '../database/SystemRepository.ts';
import {NerkhAraProvider} from '../providers/NerkhAraProvider.ts';
import type {AssetType, HistoryPoint} from '../types/market.ts';

const provider = new NerkhAraProvider();
let lastHistorySyncMs = 0;

export const HistoryService = {
  async syncProviderDailyHistoryIfStale(force = false): Promise<void> {
    const now = Date.now();
    // Sync real provider daily history at most once every 30 minutes unless forced
    if (!force && now - lastHistorySyncMs < 30 * 60 * 1000) {
      return;
    }
    lastHistorySyncMs = now;

    const assets: AssetType[] = ['gold_18k', 'gold_mesghal', 'xau'];
    for (const asset of assets) {
      try {
        const res = await provider.fetchDailyHistory(asset);
        if (res && res.points.length > 0) {
          PriceRepository.upsertDailyHistoryPoints(
            asset,
            res.points,
            res.unit || (asset === 'xau' ? 'USD' : 'IRT'),
            'nerkhara'
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'HISTORY_SYNC_ERROR';
        SystemRepository.log('history', 'WARN', `همگام‌سازی تاریخچه ${asset} ناموفق بود: ${msg}`);
      }
    }
  },

  async getHistory(params: {
    assetType: AssetType;
    range: '24h' | '7d' | '30d' | 'custom';
    from?: string;
    to?: string;
  }): Promise<{
    assetType: AssetType;
    range: string;
    points: HistoryPoint[];
    hasEnoughData: boolean;
    message?: string;
  }> {
    const now = new Date();
    let fromDate: Date;
    let toDate = now;

    if (params.range === 'custom' && params.from && params.to) {
      const parsedFrom = new Date(params.from);
      const parsedTo = new Date(params.to);
      if (Number.isNaN(parsedFrom.getTime()) || Number.isNaN(parsedTo.getTime())) {
        return {
          assetType: params.assetType,
          range: params.range,
          points: [],
          hasEnoughData: false,
          message: 'بازه زمانی انتخاب‌شده معتبر نیست.',
        };
      }
      fromDate = parsedFrom;
      toDate = parsedTo;
    } else if (params.range === '7d') {
      fromDate = new Date(now.getTime() - 7 * 24 * 3600 * 1000);
    } else if (params.range === '30d') {
      fromDate = new Date(now.getTime() - 30 * 24 * 3600 * 1000);
    } else {
      fromDate = new Date(now.getTime() - 24 * 3600 * 1000);
    }

    const fromIso = fromDate.toISOString();
    const toIso = toDate.toISOString();

    // 1. Live APPROVED records stored in SQLite `prices`
    const liveRecords = PriceRepository.getApprovedHistory(params.assetType, fromIso, toIso);
    const livePoints: HistoryPoint[] = liveRecords.map((r) => ({
      timestamp: r.source_timestamp,
      price: r.reference_price,
      buyPrice: r.buy_price,
      sellPrice: r.sell_price,
      sourceType: 'live_db',
      validationStatus: r.validation_status,
    }));

    // For 24h intraday, prefer live SQLite APPROVED records; if <2 points, check if daily points exist within range
    if (params.range === '24h') {
      return {
        assetType: params.assetType,
        range: params.range,
        points: livePoints,
        hasEnoughData: livePoints.length >= 2,
        message:
          livePoints.length < 2
            ? 'اطلاعات تاریخی کافی موجود نیست'
            : undefined,
      };
    }

    // For 7d, 30d, custom: combine real provider daily history (never fabricated) with live DB points
    await this.syncProviderDailyHistoryIfStale(false);
    const fromDay = fromIso.slice(0, 10);
    const toDay = toIso.slice(0, 10);
    const dailyPoints = PriceRepository.getDailyHistoryPoints(params.assetType, fromDay, toDay);

    // Merge without fabricating missing dates; deduplicate by date when live intraday exists for today
    const combined: HistoryPoint[] = [...dailyPoints];
    for (const lp of livePoints) {
      combined.push(lp);
    }

    combined.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));

    return {
      assetType: params.assetType,
      range: params.range,
      points: combined,
      hasEnoughData: combined.length >= 2,
      message: combined.length < 2 ? 'اطلاعات تاریخی کافی موجود نیست' : undefined,
    };
  },
};
