import {
  KeyRound,
  Lock,
  LogOut,
  RefreshCw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import React, {useCallback, useEffect, useState} from 'react';
import type {InspectionResult, PriceRecord, SystemLogEntry} from '../types/market.ts';
import {
  formatPrice,
  formatTehranDateTime,
  toPersianDigits,
  translateAssetName,
  translateValidationStatus,
} from '../utils/formatters.ts';
import {InspectorPage} from './InspectorPage.tsx';
import {StatusPage} from './StatusPage.tsx';

interface AdminOverview {
  providers: {
    primary: {id: string; configured: boolean};
    auxiliary?: {
      id: string;
      configured: boolean;
      intervalSeconds?: number;
      endpoint?: string;
      marketOpen?: boolean | null;
      lastFetchAt?: string | null;
      lastSourceTimestamp?: string | null;
      lastError?: string | null;
      extraRates?: {coinFull?: number | null; usd?: number | null};
      latestQuotes?: Array<{
        assetType: 'gold_18k' | 'gold_mesghal' | 'xau';
        price: number | null;
        currency: string;
        changePct: number | null;
        sourceTimestamp: string | null;
      }>;
    };
    secondary: {
      id: string;
      configured: boolean;
      intervalSeconds?: number;
      baseUrl?: string;
      keyConfigured?: boolean;
      remainingDay?: number | null;
      remainingMonth?: number | null;
      freshnessSec?: number | null;
      lastFetchAt?: string | null;
      lastError?: string | null;
    };
  };
  priceService: {
    lastSuccessfulFetch: string | null;
    lastAttemptAt: string | null;
    lastError: string | null;
    isFetching: boolean;
    refreshIntervalSeconds: number;
  };
  aiService: {
    enabled: boolean;
    keyConfigured: boolean;
    modelName: string;
    allowedModels: string[];
    modelVerified: boolean;
    dailyLimit: number;
    dailyUsed: number;
    inspectionIntervalSeconds: number;
    lastError: string | null;
    auxiliaryConfigured?: boolean;
    auxiliaryModelName?: string;
    auxiliaryLastUsedAt?: string | null;
    auxiliaryLastError?: string | null;
  };
  settings: Record<string, string>;
  counts: {approved: number; review: number; rejected: number};
  recentPrices: PriceRecord[];
  reviewRecords: PriceRecord[];
  rejectedRecords: PriceRecord[];
  inspectionHistory: InspectionResult[];
  logs: SystemLogEntry[];
}

interface AdminPageProps {
  token: string | null;
  onSetToken: (token: string | null) => void;
  onShowToast: (msg: string) => void;
  onDataMutated: () => Promise<void>;
}

export const AdminPage: React.FC<AdminPageProps> = ({
  token,
  onSetToken,
  onShowToast,
  onDataMutated,
}) => {
  const [authState, setAuthState] = useState<{
    loaded: boolean;
    needsSetup: boolean;
    envConfigured: boolean;
  }>({loaded: false, needsSetup: false, envConfigured: false});

  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);
  const [activeTab, setActiveTab] = useState<
    'overview' | 'inspector' | 'status' | 'review' | 'rejected' | 'history' | 'logs'
  >('overview');

  const [refreshInterval, setRefreshInterval] = useState('20');
  const [secondaryInterval, setSecondaryInterval] = useState('1800');
  const [auxiliaryInterval, setAuxiliaryInterval] = useState('20');
  const [inspectionInterval, setInspectionInterval] = useState('300');
  const [geminiEnabled, setGeminiEnabled] = useState(true);
  const [geminiModel, setGeminiModel] = useState('gemini-4-hydrogen');
  const [geminiDailyLimit, setGeminiDailyLimit] = useState('350');
  const [secondaryUrl, setSecondaryUrl] = useState('');
  const [savingSettings, setSavingSettings] = useState(false);
  const [actionBusy, setActionBusy] = useState<string | null>(null);

  const fetchAuthStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/auth/status');
      const json = (await res.json()) as {
        ok: boolean;
        needsSetup: boolean;
        envConfigured: boolean;
      };
      setAuthState({
        loaded: true,
        needsSetup: json.needsSetup,
        envConfigured: json.envConfigured,
      });
    } catch {
      setAuthState({loaded: true, needsSetup: false, envConfigured: false});
    }
  }, []);

  const fetchOverview = useCallback(async () => {
    if (!token) return;
    setLoadingOverview(true);
    try {
      const res = await fetch('/api/admin/overview', {
        headers: {Authorization: `Bearer ${token}`},
      });
      if (res.status === 401) {
        onSetToken(null);
        return;
      }
      const json = (await res.json()) as AdminOverview & {ok: boolean};
      if (json.ok) {
        setOverview(json);
        setRefreshInterval(json.settings.refresh_interval_seconds || '20');
        setSecondaryInterval(json.settings.secondary_interval_seconds || '1800');
        setAuxiliaryInterval(json.settings.auxiliary_interval_seconds || '20');
        setInspectionInterval(json.settings.inspection_interval_seconds || '300');
        setGeminiEnabled(json.settings.gemini_enabled !== 'false');
        setGeminiModel(json.settings.gemini_model || json.aiService.modelName);
        setGeminiDailyLimit(json.settings.gemini_daily_limit || '350');
        setSecondaryUrl(json.settings.secondary_provider_url || '');
      }
    } catch {
      onShowToast('خطا در دریافت اطلاعات پنل مدیریت.');
    } finally {
      setLoadingOverview(false);
    }
  }, [token, onSetToken, onShowToast]);

  useEffect(() => {
    void fetchAuthStatus();
  }, [fetchAuthStatus]);

  useEffect(() => {
    if (token) {
      void fetchOverview();
    }
  }, [token, fetchOverview]);

  const handleSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (password.length < 8) {
      setAuthError('رمز عبور باید حداقل ۸ کاراکتر باشد.');
      return;
    }
    if (password !== confirmPassword) {
      setAuthError('رمز عبور و تکرار آن یکسان نیستند.');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/auth/setup', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({password}),
      });
      const json = (await res.json()) as {ok: boolean; token?: string; error?: string};
      if (!res.ok || !json.ok || !json.token) {
        setAuthError(json.error || 'خطا در ثبت رمز عبور.');
        return;
      }
      setPassword('');
      setConfirmPassword('');
      onSetToken(json.token);
      onShowToast('رمز عبور مدیر با موفقیت تنظیم و وارد شدید.');
    } catch {
      setAuthError('خطا در برقراری ارتباط با سرور.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    if (!password) {
      setAuthError('لطفاً رمز عبور مدیر را وارد کنید.');
      return;
    }
    setAuthBusy(true);
    try {
      const res = await fetch('/api/admin/auth/login', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({password}),
      });
      const json = (await res.json()) as {
        ok: boolean;
        token?: string;
        error?: string;
        needsSetup?: boolean;
      };
      if (!res.ok || !json.ok || !json.token) {
        if (json.needsSetup) {
          await fetchAuthStatus();
        }
        setAuthError(json.error || 'ورود ناموفق بود.');
        return;
      }
      setPassword('');
      onSetToken(json.token);
    } catch {
      setAuthError('خطا در ارتباط با سرور.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;
    setSavingSettings(true);
    try {
      const res = await fetch('/api/admin/settings', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          refresh_interval_seconds: Number(refreshInterval),
          secondary_interval_seconds: Number(secondaryInterval),
          auxiliary_interval_seconds: Number(auxiliaryInterval),
          inspection_interval_seconds: Number(inspectionInterval),
          gemini_enabled: geminiEnabled,
          gemini_model: geminiModel,
          gemini_daily_limit: Number(geminiDailyLimit),
          secondary_provider_url: secondaryUrl,
        }),
      });
      const json = (await res.json()) as {ok: boolean; error?: string};
      if (!res.ok || !json.ok) {
        onShowToast(json.error || 'خطا در ذخیره تنظیمات.');
        return;
      }
      onShowToast('تنظیمات سیستم با موفقیت ذخیره شد.');
      await fetchOverview();
    } catch {
      onShowToast('خطا در ذخیره تنظیمات.');
    } finally {
      setSavingSettings(false);
    }
  };

  const runAdminAction = async (path: string, name: string) => {
    if (!token) return;
    setActionBusy(name);
    try {
      const res = await fetch(path, {
        method: 'POST',
        headers: {Authorization: `Bearer ${token}`},
      });
      const json = (await res.json()) as {ok: boolean; error?: string};
      if (json.ok) {
        onShowToast('عملیات با موفقیت انجام شد.');
      } else {
        onShowToast(json.error || 'عملیات با خطا مواجه شد.');
      }
      await fetchOverview();
      await onDataMutated();
    } catch {
      onShowToast('خطا در اجرای دستور مدیریتی.');
    } finally {
      setActionBusy(null);
    }
  };

  if (!token) {
    return (
      <div className="max-w-md mx-auto py-8">
        <div className="rounded-[10px] glass-panel p-6 sm:p-8">
          <div className="flex items-center gap-3 mb-5">
            <div className="p-2.5 rounded-lg bg-[#f89640]/15 text-[#c9580e] dark:text-[#ffd6aa]">
              {authState.needsSetup ? (
                <KeyRound className="w-5 h-5" />
              ) : (
                <Lock className="w-5 h-5" />
              )}
            </div>
            <div>
              <h1 className="text-lg font-extrabold text-[var(--nn-cream)]">
                {authState.needsSetup ? 'راه‌اندازی اولیه پنل مدیریت' : 'ورود به پنل مدیریت نرخ‌نما'}
              </h1>
              <p className="text-xs text-[var(--nn-mid)] mt-0.5">
                {authState.needsSetup
                  ? 'رمز عبور مدیر در متغیرهای محیطی تنظیم نشده است؛ لطفاً رمز عبور اولیه را ثبت کنید.'
                  : 'دسترسی محدود به مدیر سیستم با احراز هویت امن سرور'}
              </p>
            </div>
          </div>

          {!authState.loaded ? (
            <div className="py-6 text-center text-xs text-[var(--nn-mid)]">در حال بررسی وضعیت...</div>
          ) : authState.needsSetup ? (
            <form onSubmit={(e) => void handleSetup(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[var(--nn-soft)] mb-1.5">
                  رمز عبور جدید مدیر (حداقل ۸ کاراکتر)
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg glass-input px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#f89640]"
                  required
                  minLength={8}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--nn-soft)] mb-1.5">
                  تکرار رمز عبور
                </label>
                <input
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="w-full rounded-lg glass-input px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#f89640]"
                  required
                  minLength={8}
                />
              </div>
              {authError && (
                <div className="text-xs text-rose-600 dark:text-rose-400">{authError}</div>
              )}
              <button
                type="submit"
                disabled={authBusy}
                className="w-full rounded-lg bg-[#e26a18] hover:bg-[#f89640] text-[#050302] font-bold py-2.5 text-sm transition-colors disabled:opacity-50"
              >
                {authBusy ? 'در حال ثبت...' : 'ثبت رمز و ورود به پنل'}
              </button>
            </form>
          ) : (
            <form onSubmit={(e) => void handleLogin(e)} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[var(--nn-soft)] mb-1.5">
                  رمز عبور مدیر
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-lg glass-input px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#f89640]"
                  required
                />
              </div>
              {authError && (
                <div className="text-xs text-rose-600 dark:text-rose-400">{authError}</div>
              )}
              <button
                type="submit"
                disabled={authBusy}
                className="w-full rounded-lg bg-[#e26a18] hover:bg-[#f89640] text-[#050302] font-bold py-2.5 text-sm transition-colors disabled:opacity-50"
              >
                {authBusy ? 'در حال بررسی...' : 'ورود امن'}
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-[var(--nn-cream)]">
            پنل مدیریت فنی نرخ‌نما
          </h1>
          <p className="text-xs text-[var(--nn-mid)] mt-1">
            مدیریت منابع قیمت، تنظیمات Gemini، بازرس هوشمند، وضعیت سرویس‌ها و گزارش‌های سیستم
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void runAdminAction('/api/admin/actions/fetch', 'fetch')}
            disabled={actionBusy !== null}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#e26a18] hover:bg-[#f89640] text-[#050302] font-semibold px-3.5 py-2 text-xs min-h-[40px] disabled:opacity-50 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${actionBusy === 'fetch' ? 'animate-spin' : ''}`} />
            <span>دریافت دستی قیمت</span>
          </button>

          <button
            type="button"
            onClick={() => void runAdminAction('/api/admin/actions/inspect', 'inspect')}
            disabled={actionBusy !== null}
            className="inline-flex items-center gap-1.5 rounded-lg glass-subtle px-3.5 py-2 text-xs font-medium text-[var(--nn-cream)] hover:border-[rgba(255,214,170,0.32)] min-h-[40px] disabled:opacity-50 transition-colors"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>بازرسی دستی</span>
          </button>

          <button
            type="button"
            onClick={() => onSetToken(null)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 text-rose-600 dark:text-rose-300 px-3.5 py-2 text-xs font-medium hover:bg-rose-500/20 min-h-[40px] transition-colors"
          >
            <LogOut className="w-4 h-4" />
            <span>خروج</span>
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg glass-subtle w-fit">
        {(
          [
            {id: 'overview', label: 'تنظیمات و وضعیت فنی'},
            {id: 'inspector', label: 'بازرسی هوشمند'},
            {id: 'status', label: 'وضعیت سرویس و API'},
            {id: 'review', label: `رکوردهای REVIEW (${toPersianDigits(overview?.counts.review ?? 0)})`},
            {id: 'rejected', label: `رکوردهای REJECTED (${toPersianDigits(overview?.counts.rejected ?? 0)})`},
            {id: 'history', label: 'تاریخچه قیمت و بازرسی'},
            {id: 'logs', label: 'لاگ‌های سیستم'},
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap min-h-[36px] ${
              activeTab === tab.id
                ? 'bg-[#e26a18] text-[#050302] dark:bg-[#f89640]/20 dark:text-[#ffd6aa] dark:border dark:border-[#f89640]/35 font-semibold'
                : 'text-[var(--nn-mid)] hover:text-[var(--nn-cream)]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {loadingOverview && !overview ? (
        <div className="rounded-[10px] glass-panel p-8 text-center text-sm text-[var(--nn-mid)]">
          در حال بارگذاری اطلاعات فنی...
        </div>
      ) : overview ? (
        <>
          {activeTab === 'overview' && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              {/* Technical Diagnostics */}
              <div className="rounded-[10px] glass-panel p-6 space-y-4">
                <h2 className="text-base font-bold text-[var(--nn-cream)]">
                  وضعیت فنی منابع قیمت و Gemini
                </h2>
                <div className="space-y-2.5 text-xs">
                  <div className="flex justify-between py-2 border-b border-[var(--nn-line)]">
                    <span className="text-[var(--nn-mid)]">منبع اولیه فعال:</span>
                    <span className="font-mono-num font-semibold text-[var(--nn-cream)] dark:text-[#ffd6aa]">
                      NerkhAra API v1 ({overview.providers.primary.configured ? 'متصل' : 'غیرفعال'})
                    </span>
                  </div>
                  <div className="flex flex-col gap-1.5 py-2 border-b border-[var(--nn-line)]">
                    <div className="flex justify-between gap-2">
                      <span className="text-[var(--nn-mid)]">منبع کمکی و پشتیبان (طلاسنج):</span>
                      <span className="font-mono-num text-[var(--nn-soft)] text-left">
                        {overview.providers.auxiliary?.lastError
                          ? `خطا (${overview.providers.auxiliary.lastError})`
                          : overview.providers.auxiliary?.lastFetchAt
                            ? `متصل · بروزرسانی ${formatTehranDateTime(overview.providers.auxiliary.lastSourceTimestamp || overview.providers.auxiliary.lastFetchAt)}`
                            : 'فعال (talasanj.info)'}
                      </span>
                    </div>
                    {overview.providers.auxiliary?.latestQuotes &&
                      overview.providers.auxiliary.latestQuotes.length > 0 && (
                        <div className="flex flex-wrap gap-2 text-[11px] font-mono-num text-[var(--nn-mid)]">
                          {overview.providers.auxiliary.latestQuotes.map((q) => (
                            <span
                              key={q.assetType}
                              className="rounded px-2 py-0.5 glass-subtle text-[var(--nn-soft)]"
                            >
                              {translateAssetName(q.assetType)}:{' '}
                              {q.price !== null ? formatPrice(q.price, q.currency) : '—'}
                            </span>
                          ))}
                        </div>
                      )}
                  </div>
                  <div className="flex justify-between py-2 border-b border-[var(--nn-line)]">
                    <span className="text-[var(--nn-mid)]">منبع دوم (EZRate API v1):</span>
                    <span className="font-mono-num text-[var(--nn-soft)] text-left">
                      {overview.providers.secondary.keyConfigured
                        ? `متصل (${overview.providers.secondary.baseUrl})`
                        : `آماده (${overview.providers.secondary.baseUrl} · کلید EZRATE_API_KEY تنظیم نشده)`}
                    </span>
                  </div>
                  {overview.providers.secondary.remainingDay !== null &&
                    overview.providers.secondary.remainingDay !== undefined && (
                      <div className="flex justify-between py-2 border-b border-[var(--nn-line)]">
                        <span className="text-[var(--nn-mid)]">سهمیه باقیمانده EZRate:</span>
                        <span className="font-mono-num text-[var(--nn-soft)]">
                          روزانه: {toPersianDigits(overview.providers.secondary.remainingDay)} · ماهانه:{' '}
                          {toPersianDigits(overview.providers.secondary.remainingMonth ?? 0)}
                        </span>
                      </div>
                    )}
                  {overview.providers.secondary.lastError && (
                    <div className="flex justify-between py-2 border-b border-[var(--nn-line)]">
                      <span className="text-[var(--nn-mid)]">وضعیت منبع دوم:</span>
                      <span className="text-[#c9580e] dark:text-[#f89640]">
                        {overview.providers.secondary.lastError}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between py-2 border-b border-[var(--nn-line)]">
                    <span className="text-[var(--nn-mid)]">آخرین درخواست موفق:</span>
                    <span className="font-mono-num text-[var(--nn-soft)]">
                      {formatTehranDateTime(overview.priceService.lastSuccessfulFetch)}
                    </span>
                  </div>
                  <div className="flex justify-between py-2 border-b border-[var(--nn-line)]">
                    <span className="text-[var(--nn-mid)]">خطای اخیر API قیمت:</span>
                    <span className="text-rose-600 dark:text-rose-400">
                      {overview.priceService.lastError || 'بدون خطا'}
                    </span>
                  </div>
                  <div className="flex justify-between py-2 border-b border-[var(--nn-line)]">
                    <span className="text-[var(--nn-mid)]">وضعیت کلید و مدل Gemini:</span>
                    <span className="font-mono-num text-[var(--nn-soft)]">
                      {overview.aiService.keyConfigured ? 'کلید تنظیم‌شده' : 'کلید موجود نیست'} ·{' '}
                      {overview.aiService.modelName} ({overview.aiService.modelVerified ? 'تاییدشده' : 'تاییدنشده'})
                    </span>
                  </div>
                  <div className="flex justify-between py-2 border-b border-[var(--nn-line)]">
                    <span className="text-[var(--nn-mid)]">ایجینت کمکی (هنگام محدودیت Gemini):</span>
                    <span className="font-mono-num text-[var(--nn-soft)]">
                      {overview.aiService.auxiliaryConfigured ? 'کلید تنظیم‌شده' : 'کلید موجود نیست'} ·{' '}
                      {overview.aiService.auxiliaryModelName || 'experiential-small-model'}
                    </span>
                  </div>
                  <div className="flex justify-between py-2 border-b border-[var(--nn-line)]">
                    <span className="text-[var(--nn-mid)]">دوره بازرسی خودکار هوش مصنوعی:</span>
                    <span className="font-mono-num text-[var(--nn-soft)]">
                      هر {toPersianDigits(Math.round(overview.aiService.inspectionIntervalSeconds / 60))} دقیقه ({toPersianDigits(overview.aiService.inspectionIntervalSeconds)} ثانیه)
                    </span>
                  </div>
                  <div className="flex justify-between py-2">
                    <span className="text-[var(--nn-mid)]">خطای اخیر Gemini:</span>
                    <span className="text-rose-600 dark:text-rose-400">
                      {overview.aiService.lastError || 'بدون خطا'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Admin Settings Form */}
              <form
                onSubmit={(e) => void handleSaveSettings(e)}
                className="rounded-[10px] glass-panel p-6 space-y-4"
              >
                <h2 className="text-base font-bold text-[var(--nn-cream)]">
                  پیکربندی سیستم
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block text-[var(--nn-soft)] mb-1">
                      فاصله بروزرسانی خودکار (ثانیه)
                    </label>
                    <select
                      value={refreshInterval}
                      onChange={(e) => setRefreshInterval(e.target.value)}
                      className="w-full rounded-lg glass-input px-3 py-2 font-mono-num"
                    >
                      <option value="20">۲۰ ثانیه (بروزرسانی زنده طلاسنج - پیش‌فرض)</option>
                      <option value="60">۶۰ ثانیه (هر ۱ دقیقه)</option>
                      <option value="120">۱۲۰ ثانیه (هر ۲ دقیقه)</option>
                      <option value="300">۳۰۰ ثانیه (۵ دقیقه)</option>
                      <option value="600">۶۰۰ ثانیه (۱۰ دقیقه)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[var(--nn-soft)] mb-1">
                      سقف بازرسی روزانه Gemini
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={5000}
                      value={geminiDailyLimit}
                      onChange={(e) => setGeminiDailyLimit(e.target.value)}
                      className="w-full rounded-lg glass-input px-3 py-2 font-mono-num"
                    />
                  </div>

                  <div>
                    <label className="block text-[var(--nn-soft)] mb-1">
                      مدل فعال Gemini
                    </label>
                    <select
                      value={geminiModel}
                      onChange={(e) => setGeminiModel(e.target.value)}
                      className="w-full rounded-lg glass-input px-3 py-2 font-mono"
                      dir="ltr"
                    >
                      {overview.aiService.allowedModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="flex items-end pb-1">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={geminiEnabled}
                        onChange={(e) => setGeminiEnabled(e.target.checked)}
                        className="rounded border-[var(--nn-glass-border)] accent-[#e26a18] w-4 h-4"
                      />
                      <span className="text-[var(--nn-soft)] font-medium">
                        فعال بودن بازرس و دستیار Gemini
                      </span>
                    </label>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  <div>
                    <label className="block text-[var(--nn-soft)] mb-1">
                      بازه بازرسی هوشمند بروزرسانی API (ثانیه)
                    </label>
                    <select
                      value={inspectionInterval}
                      onChange={(e) => setInspectionInterval(e.target.value)}
                      className="w-full rounded-lg glass-input px-3 py-2 font-mono-num"
                    >
                      <option value="300">۳۰۰ ثانیه (هر ۵ دقیقه - پیش‌فرض)</option>
                      <option value="180">۱۸۰ ثانیه (هر ۳ دقیقه)</option>
                      <option value="600">۶۰۰ ثانیه (هر ۱۰ دقیقه)</option>
                      <option value="900">۹۰۰ ثانیه (هر ۱۵ دقیقه)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[var(--nn-soft)] mb-1">
                      بازه بررسی منبع کمکی طلاسنج (ثانیه)
                    </label>
                    <select
                      value={auxiliaryInterval}
                      onChange={(e) => setAuxiliaryInterval(e.target.value)}
                      className="w-full rounded-lg glass-input px-3 py-2 font-mono-num"
                    >
                      <option value="20">۲۰ ثانیه (همگام با طلاسنج - پیش‌فرض)</option>
                      <option value="60">۶۰ ثانیه (هر ۱ دقیقه)</option>
                      <option value="120">۱۲۰ ثانیه (۲ دقیقه)</option>
                      <option value="300">۳۰۰ ثانیه (۵ دقیقه)</option>
                      <option value="600">۶۰۰ ثانیه (۱۰ دقیقه)</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[var(--nn-soft)] mb-1">
                      فاصله بروزرسانی منبع دوم (ثانیه)
                    </label>
                    <select
                      value={secondaryInterval}
                      onChange={(e) => setSecondaryInterval(e.target.value)}
                      className="w-full rounded-lg glass-input px-3 py-2 font-mono-num"
                    >
                      <option value="1800">۱۸۰۰ ثانیه (۳۰ دقیقه - بهینه پلن رایگان)</option>
                      <option value="900">۹۰۰ ثانیه (۱۵ دقیقه)</option>
                      <option value="300">۳۰۰ ثانیه (۵ دقیقه)</option>
                      <option value="60">۶۰ ثانیه (پلن حرفه‌ای)</option>
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-[var(--nn-soft)] mb-1">
                      آدرس پایه سفارشی منبع دوم (اختیاری)
                    </label>
                    <input
                      type="url"
                      dir="ltr"
                      value={secondaryUrl}
                      onChange={(e) => setSecondaryUrl(e.target.value)}
                      placeholder="https://api.ezrate.me/v1"
                      className="w-full rounded-lg glass-input px-3 py-2 font-mono"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingSettings}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#e26a18] hover:bg-[#f89640] text-[#050302] font-semibold px-4 py-2.5 text-xs transition-colors disabled:opacity-50"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingSettings ? 'در حال ذخیره...' : 'ذخیره تنظیمات'}</span>
                </button>
              </form>
            </div>
          )}

          {(activeTab === 'review' || activeTab === 'rejected') && (
            <div className="rounded-[10px] glass-panel p-5">
              <h2 className="text-base font-bold text-[var(--nn-cream)] mb-4 flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-[#f89640]" />
                <span>
                  {activeTab === 'review'
                    ? 'رکوردهای نیازمند بررسی (REVIEW)'
                    : 'رکوردهای ردشده (REJECTED)'}
                </span>
              </h2>
              {(activeTab === 'review' ? overview.reviewRecords : overview.rejectedRecords).length ===
              0 ? (
                <p className="text-xs text-[var(--nn-mid)]">هیچ رکوردی در این وضعیت ثبت نشده است.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-right">
                    <thead>
                      <tr className="border-b border-[var(--nn-line)] text-[var(--nn-mid)]">
                        <th className="py-2 px-3">دارایی</th>
                        <th className="py-2 px-3">قیمت مرجع</th>
                        <th className="py-2 px-3">زمان دریافت</th>
                        <th className="py-2 px-3">توضیحات اعتبارسنجی</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--nn-line)]">
                      {(activeTab === 'review'
                        ? overview.reviewRecords
                        : overview.rejectedRecords
                      ).map((r) => (
                        <tr key={r.id}>
                          <td className="py-2.5 px-3 font-medium text-[var(--nn-cream)]">
                            {translateAssetName(r.asset_type)}
                          </td>
                          <td className="py-2.5 px-3 font-mono-num text-[var(--nn-soft)]">
                            {formatPrice(r.reference_price, r.currency)} {r.unit}
                          </td>
                          <td className="py-2.5 px-3 font-mono-num text-[var(--nn-mid)]">
                            {formatTehranDateTime(r.received_at)}
                          </td>
                          <td className="py-2.5 px-3 text-[#c9580e] dark:text-[#ffd6aa]">
                            {r.validation_notes || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeTab === 'history' && (
            <div className="rounded-[10px] glass-panel p-5">
              <h2 className="text-base font-bold text-[var(--nn-cream)] mb-4">
                تاریخچه اخیر قیمت‌های ثبت‌شده
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-right">
                  <thead>
                    <tr className="border-b border-[var(--nn-line)] text-[var(--nn-mid)]">
                      <th className="py-2 px-3">شناسه</th>
                      <th className="py-2 px-3">دارایی</th>
                      <th className="py-2 px-3">قیمت مرجع</th>
                      <th className="py-2 px-3">منبع</th>
                      <th className="py-2 px-3">اعتبار</th>
                      <th className="py-2 px-3">بازرسی AI</th>
                      <th className="py-2 px-3">زمان منبع</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--nn-line)]">
                    {overview.recentPrices.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 px-3 font-mono-num text-[var(--nn-mid)]">
                          #{toPersianDigits(r.id)}
                        </td>
                        <td className="py-2.5 px-3 text-[var(--nn-cream)]">
                          {translateAssetName(r.asset_type)}
                        </td>
                        <td className="py-2.5 px-3 font-mono-num text-[var(--nn-soft)]">
                          {formatPrice(r.reference_price, r.currency)} {r.unit}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[var(--nn-mid)]">{r.source}</td>
                        <td className="py-2.5 px-3 text-[var(--nn-soft)]">
                          {translateValidationStatus(r.validation_status).label}
                        </td>
                        <td className="py-2.5 px-3 text-[var(--nn-soft)]">
                          {translateValidationStatus(r.inspection_status).label}
                        </td>
                        <td className="py-2.5 px-3 font-mono-num text-[var(--nn-mid)]">
                          {formatTehranDateTime(r.source_timestamp)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'inspector' && (
            <InspectorPage
              token={token}
              onUnauthorized={() => onSetToken(null)}
              onRefreshPrices={async () => {
                await runAdminAction('/api/admin/actions/fetch', 'fetch');
              }}
              onShowToast={onShowToast}
            />
          )}

          {activeTab === 'status' && (
            <StatusPage token={token} onUnauthorized={() => onSetToken(null)} />
          )}

          {activeTab === 'logs' && (
            <div className="rounded-[10px] glass-panel p-5">
              <h2 className="text-base font-bold text-[var(--nn-cream)] mb-4 flex items-center gap-2">
                <Terminal className="w-4 h-4 text-[#f89640]" />
                <span>لاگ‌های فنی سیستم</span>
              </h2>
              <div className="space-y-2 max-h-96 overflow-y-auto text-xs">
                {overview.logs.map((log) => (
                  <div
                    key={log.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg glass-subtle px-3.5 py-2.5"
                  >
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`font-mono font-bold ${
                          log.level === 'ERROR'
                            ? 'text-rose-600 dark:text-rose-400'
                            : log.level === 'WARN'
                            ? 'text-[#c9580e] dark:text-[#f89640]'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        [{log.level}]
                      </span>
                      <span className="font-mono text-[var(--nn-mid)]">{log.service}:</span>
                      <span className="text-[var(--nn-cream)]">{log.message}</span>
                    </div>
                    <span className="font-mono-num text-[11px] text-[var(--nn-mid)] whitespace-nowrap">
                      {formatTehranDateTime(log.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
};
