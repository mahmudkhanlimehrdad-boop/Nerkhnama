import {Router} from 'express';
import {HistoryService} from '../../services/HistoryService.ts';
import {PriceService} from '../../services/PriceService.ts';
import type {AssetType} from '../../types/market.ts';
import {createRateLimiter} from '../middleware/security.ts';

export const pricesRouter = Router();

const manualRefreshLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 6,
  keyPrefix: 'manual-refresh',
});

// GET /api/prices/latest — Returns validated approved prices + compact Android widget payload
pricesRouter.get('/latest', (_req, res) => {
  const data = PriceService.getLatestApprovedPublicPrices();
  res.json({
    ok: true,
    timezone: 'Asia/Tehran',
    assets: data.assets,
    staleWarning: data.staleWarning,
    lastSuccessfulFetch: data.lastSuccessfulFetch,
    serviceAvailable: data.serviceAvailable,
    error: data.error,
    pricingConfig: data.pricingConfig,
    widget: data.androidWidget,
  });
});

// GET /api/prices/history?asset=gold_18k&range=24h|7d|30d|custom&from=...&to=...
pricesRouter.get('/history', async (req, res) => {
  const assetParam = String(req.query.asset || 'gold_18k');
  const rangeParam = String(req.query.range || '24h');
  const from = typeof req.query.from === 'string' ? req.query.from : undefined;
  const to = typeof req.query.to === 'string' ? req.query.to : undefined;

  if (!['gold_18k', 'gold_mesghal', 'xau'].includes(assetParam)) {
    res.status(400).json({ok: false, error: 'نوع دارایی نامعتبر است.'});
    return;
  }

  if (!['24h', '7d', '30d', 'custom'].includes(rangeParam)) {
    res.status(400).json({ok: false, error: 'بازه زمانی نامعتبر است.'});
    return;
  }

  try {
    const history = await HistoryService.getHistory({
      assetType: assetParam as AssetType,
      range: rangeParam as '24h' | '7d' | '30d' | 'custom',
      from,
      to,
    });
    res.json({ok: true, ...history});
  } catch {
    res.status(500).json({ok: false, error: 'خطا در بازیابی تاریخچه قیمت‌ها.'});
  }
});

// GET /api/prices/status — Price service status & refresh metadata
pricesRouter.get('/status', (_req, res) => {
  const data = PriceService.getLatestApprovedPublicPrices();
  res.json({
    ok: true,
    status: PriceService.lastError ? 'DEGRADED' : 'OK',
    isFetching: PriceService.isFetching,
    lastSuccessfulFetch: data.lastSuccessfulFetch,
    lastAttemptAt: PriceService.lastAttemptAt,
    lastError: PriceService.lastError,
    refreshIntervalSeconds: PriceService.getRefreshIntervalSeconds(),
    staleWarning: data.staleWarning,
  });
});

// POST /api/prices/refresh — Rate-limited manual price fetch
pricesRouter.post('/refresh', manualRefreshLimiter, async (_req, res) => {
  const result = await PriceService.refreshPrices('manual');
  const latest = PriceService.getLatestApprovedPublicPrices();
  res.json({
    ok: result.success,
    fetchResult: result,
    assets: latest.assets,
    staleWarning: latest.staleWarning,
    lastSuccessfulFetch: latest.lastSuccessfulFetch,
    widget: latest.androidWidget,
  });
});
