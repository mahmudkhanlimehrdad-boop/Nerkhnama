import {Router} from 'express';
import {AuxiliaryAiClient} from '../../ai/AuxiliaryAiClient.ts';
import {GeminiClientManager} from '../../ai/GeminiClient.ts';
import {InspectionRepository} from '../../database/InspectionRepository.ts';
import {PriceRepository} from '../../database/PriceRepository.ts';
import {InspectionService} from '../../services/InspectionService.ts';
import {PriceService} from '../../services/PriceService.ts';
import type {ServiceStatusSummary} from '../../types/market.ts';
import {requireAdmin} from '../middleware/security.ts';

export const systemRouter = Router();

// GET /api/system/health — Comprehensive service & technical health check (Admin only)
systemRouter.get('/health', requireAdmin, (_req, res) => {
  const latest = PriceService.getLatestApprovedPublicPrices();
  const counts = PriceRepository.getCountsByValidationStatus();
  const latestInspection = InspectionRepository.getLatest();
  const dailyUsed = InspectionRepository.countGeminiToday();

  const summary: ServiceStatusSummary = {
    priceService: {
      status: PriceService.lastError
        ? latest.lastSuccessfulFetch
          ? 'DEGRADED'
          : 'ERROR'
        : 'OK',
      lastSuccessfulFetch: latest.lastSuccessfulFetch,
      lastAttemptAt: PriceService.lastAttemptAt,
      lastError: PriceService.lastError,
      refreshIntervalSeconds: PriceService.getRefreshIntervalSeconds(),
      isFetching: PriceService.isFetching,
      staleWarning: latest.staleWarning,
    },
    aiService: {
      enabled: GeminiClientManager.isEnabled(),
      available:
        GeminiClientManager.isEnabled() &&
        (GeminiClientManager.isKeyConfigured() || AuxiliaryAiClient.isKeyConfigured()),
      modelName: GeminiClientManager.getConfiguredModel(),
      modelVerified: GeminiClientManager.modelVerified,
      dailyLimit: GeminiClientManager.getDailyLimit(),
      dailyUsed,
      inspectionIntervalSeconds: InspectionService.getInspectionIntervalSeconds(),
      lastInspectionAt: latestInspection?.checked_at ?? null,
      lastError: GeminiClientManager.lastError,
      auxiliaryConfigured: AuxiliaryAiClient.isKeyConfigured(),
      auxiliaryModelName: AuxiliaryAiClient.getModelName(),
      auxiliaryLastUsedAt: AuxiliaryAiClient.lastUsedAt,
      auxiliaryLastError: AuxiliaryAiClient.lastError,
    },
    database: {
      connected: true,
      approvedCount: counts.approved,
      reviewCount: counts.review,
      rejectedCount: counts.rejected,
    },
  };

  res.json({
    ok: true,
    serverTimeUtc: new Date().toISOString(),
    timezone: 'Asia/Tehran',
    ...summary,
  });
});
