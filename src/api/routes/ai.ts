import {Router} from 'express';
import {AssistantService} from '../../services/AssistantService.ts';
import {InspectionService} from '../../services/InspectionService.ts';
import {createRateLimiter, requireAdmin} from '../middleware/security.ts';

export const aiRouter = Router();

const aiActionLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 10,
  keyPrefix: 'ai-actions',
});

// GET /api/ai/status (Admin only)
aiRouter.get('/status', requireAdmin, (_req, res) => {
  const status = InspectionService.getStatus();
  res.json({
    ok: true,
    enabled: status.enabled,
    available: status.enabled && (status.keyConfigured || status.auxiliaryConfigured),
    modelName: status.modelName,
    modelVerified: status.modelVerified,
    dailyLimit: status.dailyLimit,
    dailyUsed: status.dailyUsed,
    inspectionIntervalSeconds: status.inspectionIntervalSeconds,
    lastInspectionAt: status.lastInspectionAt,
    lastError: status.lastError,
    auxiliaryConfigured: status.auxiliaryConfigured,
    auxiliaryModelName: status.auxiliaryModelName,
    auxiliaryLastUsedAt: status.auxiliaryLastUsedAt,
    auxiliaryLastError: status.auxiliaryLastError,
    latestInspection: status.latestInspection,
    recordCounts: status.recordCounts,
  });
});

// GET /api/ai/history (Admin only)
aiRouter.get('/history', requireAdmin, (req, res) => {
  const limitRaw = Number.parseInt(String(req.query.limit || '20'), 10);
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 && limitRaw <= 100 ? limitRaw : 20;
  const history = InspectionService.getHistory(limit);
  res.json({ok: true, items: history});
});

// POST /api/ai/inspect — Inspect latest records (Admin only)
aiRouter.post('/inspect', requireAdmin, aiActionLimiter, async (_req, res) => {
  const outcome = await InspectionService.inspectLatest(false);
  res.json({
    ok: !outcome.error,
    ...outcome,
    status: InspectionService.getStatus(),
  });
});

// POST /api/ai/reinspect — Force re-inspection of latest records (Admin only)
aiRouter.post('/reinspect', requireAdmin, aiActionLimiter, async (_req, res) => {
  const outcome = await InspectionService.inspectLatest(true);
  res.json({
    ok: !outcome.error,
    ...outcome,
    status: InspectionService.getStatus(),
  });
});

// POST /api/ai/chat — Grounded Persian assistant
aiRouter.post('/chat', aiActionLimiter, async (req, res) => {
  const question = typeof req.body?.question === 'string' ? req.body.question : '';
  if (!question.trim()) {
    res.status(400).json({ok: false, error: 'متن پرسش نمی‌تواند خالی باشد.'});
    return;
  }

  const reply = await AssistantService.ask(question);
  res.json({
    ok: !reply.error,
    ...reply,
  });
});
