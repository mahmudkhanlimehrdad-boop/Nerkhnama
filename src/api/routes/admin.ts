import {Router} from 'express';
import {AuxiliaryAiClient} from '../../ai/AuxiliaryAiClient.ts';
import {GeminiClientManager} from '../../ai/GeminiClient.ts';
import {InspectionRepository} from '../../database/InspectionRepository.ts';
import {PriceRepository} from '../../database/PriceRepository.ts';
import {SystemRepository} from '../../database/SystemRepository.ts';
import {InspectionService} from '../../services/InspectionService.ts';
import {PriceService} from '../../services/PriceService.ts';
import {
  createRateLimiter,
  getAdminAuthState,
  hashPassword,
  issueAdminToken,
  requireAdmin,
  verifyAdminPassword,
} from '../middleware/security.ts';

export const adminRouter = Router();

const authLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  maxRequests: 10,
  keyPrefix: 'admin-auth',
});

adminRouter.get('/auth/status', (_req, res) => {
  res.json({ok: true, ...getAdminAuthState()});
});

// One-time bootstrap when ADMIN_PASSWORD env is unset
adminRouter.post('/auth/setup', authLimiter, (req, res) => {
  const state = getAdminAuthState();
  if (!state.needsSetup) {
    res.status(409).json({
      ok: false,
      error: 'رمز عبور مدیر قبلاً تنظیم شده است.',
    });
    return;
  }

  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (password.length < 8 || password.length > 128) {
    res.status(400).json({
      ok: false,
      error: 'رمز عبور باید بین ۸ تا ۱۲۸ کاراکتر باشد.',
    });
    return;
  }

  const {hash, salt} = hashPassword(password);
  const created = SystemRepository.setAdminCredentialOnce(hash, salt);
  if (!created) {
    res.status(409).json({ok: false, error: 'رمز عبور مدیر قبلاً ثبت شده است.'});
    return;
  }

  SystemRepository.log('admin', 'INFO', 'رمز عبور مدیر در راه‌اندازی اولیه ثبت شد.');
  const token = issueAdminToken();
  res.json({ok: true, token});
});

adminRouter.post('/auth/login', authLimiter, (req, res) => {
  const state = getAdminAuthState();
  if (state.needsSetup) {
    res.status(400).json({
      ok: false,
      needsSetup: true,
      error: 'ابتدا رمز عبور مدیر را تنظیم کنید.',
    });
    return;
  }

  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!password || !verifyAdminPassword(password)) {
    SystemRepository.log('admin', 'WARN', 'تلاش ناموفق برای ورود به پنل مدیریت.');
    res.status(401).json({ok: false, error: 'رمز عبور نامعتبر است.'});
    return;
  }

  const token = issueAdminToken();
  res.json({ok: true, token});
});

// Protected admin routes below
adminRouter.use(requireAdmin);

adminRouter.get('/overview', (_req, res) => {
  const settings = SystemRepository.getAllSettings();
  const counts = PriceRepository.getCountsByValidationStatus();
  const recentPrices = PriceRepository.getRecentRecords(40);
  const reviewRecords = PriceRepository.getRecordsByStatus('REVIEW', 30);
  const rejectedRecords = PriceRepository.getRecordsByStatus('REJECTED', 30);
  const inspectionHistory = InspectionRepository.getHistory(25);
  const logs = SystemRepository.getLogs(50);

  res.json({
    ok: true,
    providers: PriceService.getProviderDiagnostics(),
    priceService: {
      lastSuccessfulFetch: PriceService.lastSuccessfulFetchAt,
      lastAttemptAt: PriceService.lastAttemptAt,
      lastError: PriceService.lastError,
      isFetching: PriceService.isFetching,
      refreshIntervalSeconds: PriceService.getRefreshIntervalSeconds(),
    },
    aiService: {
      enabled: GeminiClientManager.isEnabled(),
      keyConfigured: GeminiClientManager.isKeyConfigured(),
      modelName: GeminiClientManager.getConfiguredModel(),
      allowedModels: GeminiClientManager.getAllowedModels(),
      modelVerified: GeminiClientManager.modelVerified,
      dailyLimit: GeminiClientManager.getDailyLimit(),
      dailyUsed: InspectionRepository.countGeminiToday(),
      inspectionIntervalSeconds: InspectionService.getInspectionIntervalSeconds(),
      lastError: GeminiClientManager.lastError,
      auxiliaryConfigured: AuxiliaryAiClient.isKeyConfigured(),
      auxiliaryModelName: AuxiliaryAiClient.getModelName(),
      auxiliaryLastUsedAt: AuxiliaryAiClient.lastUsedAt,
      auxiliaryLastError: AuxiliaryAiClient.lastError,
    },
    settings,
    counts,
    recentPrices,
    reviewRecords,
    rejectedRecords,
    inspectionHistory,
    logs,
  });
});

adminRouter.put('/settings', async (req, res) => {
  const body = req.body as Record<string, unknown>;

  if (body.refresh_interval_seconds !== undefined) {
    const sec = Number(body.refresh_interval_seconds);
    if (!Number.isFinite(sec) || sec < 20 || sec > 3600) {
      res.status(400).json({
        ok: false,
        error: 'فاصله بروزرسانی باید بین ۲۰ تا ۳۶۰۰ ثانیه باشد.',
      });
      return;
    }
    SystemRepository.setSetting('refresh_interval_seconds', String(Math.round(sec)));
    PriceService.restartScheduler();
  }

  if (body.secondary_interval_seconds !== undefined) {
    const sec = Number(body.secondary_interval_seconds);
    if (!Number.isFinite(sec) || sec < 60 || sec > 86400) {
      res.status(400).json({
        ok: false,
        error: 'فاصله بروزرسانی منبع دوم باید بین ۶۰ تا ۸۶۴۰۰ ثانیه باشد.',
      });
      return;
    }
    SystemRepository.setSetting('secondary_interval_seconds', String(Math.round(sec)));
  }

  if (body.auxiliary_interval_seconds !== undefined) {
    const sec = Number(body.auxiliary_interval_seconds);
    if (!Number.isFinite(sec) || sec < 20 || sec > 3600) {
      res.status(400).json({
        ok: false,
        error: 'فاصله بررسی منبع کمکی طلاسنج باید بین ۲۰ تا ۳۶۰۰ ثانیه باشد.',
      });
      return;
    }
    SystemRepository.setSetting('auxiliary_interval_seconds', String(Math.round(sec)));
  }

  if (body.inspection_interval_seconds !== undefined) {
    const sec = Number(body.inspection_interval_seconds);
    if (!Number.isFinite(sec) || sec < 60 || sec > 3600) {
      res.status(400).json({
        ok: false,
        error: 'فاصله بازرسی خودکار هوش مصنوعی باید بین ۶۰ تا ۳۶۰۰ ثانیه باشد.',
      });
      return;
    }
    SystemRepository.setSetting('inspection_interval_seconds', String(Math.round(sec)));
    InspectionService.restartScheduler();
  }

  if (body.gemini_enabled !== undefined) {
    const enabled = body.gemini_enabled === true || body.gemini_enabled === 'true';
    SystemRepository.setSetting('gemini_enabled', enabled ? 'true' : 'false');
  }

  if (body.gemini_model !== undefined) {
    const model = String(body.gemini_model).trim();
    if (!GeminiClientManager.getAllowedModels().includes(model)) {
      res.status(400).json({ok: false, error: 'مدل انتخاب‌شده در فهرست مجاز نیست.'});
      return;
    }
    SystemRepository.setSetting('gemini_model', model);
    await GeminiClientManager.verifyModelAvailability();
  }

  if (body.gemini_daily_limit !== undefined) {
    const limit = Number(body.gemini_daily_limit);
    if (!Number.isFinite(limit) || limit < 1 || limit > 5000) {
      res.status(400).json({ok: false, error: 'سقف روزانه بازرسی باید بین ۱ تا ۵۰۰۰ باشد.'});
      return;
    }
    SystemRepository.setSetting('gemini_daily_limit', String(Math.round(limit)));
  }

  if (body.secondary_provider_url !== undefined) {
    const urlStr = String(body.secondary_provider_url).trim();
    if (urlStr) {
      try {
        const parsed = new URL(urlStr);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
          throw new Error('INVALID_PROTOCOL');
        }
      } catch {
        res.status(400).json({ok: false, error: 'آدرس منبع دوم معتبر نیست.'});
        return;
      }
    }
    SystemRepository.setSetting('secondary_provider_url', urlStr);
  }

  SystemRepository.log('admin', 'INFO', 'تنظیمات سیستم توسط مدیر بروزرسانی شد.');
  res.json({ok: true, settings: SystemRepository.getAllSettings()});
});

adminRouter.post('/actions/fetch', async (_req, res) => {
  const result = await PriceService.refreshPrices('admin');
  res.json({ok: result.success, result});
});

adminRouter.post('/actions/inspect', async (_req, res) => {
  const result = await InspectionService.inspectLatest(
    true,
    undefined,
    PriceService.getLatestAuxiliaryQuotes()
  );
  res.json({ok: !result.error, result});
});
