import {ExternalLink} from 'lucide-react';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {BrandLogo} from './components/BrandLogo.tsx';
import {EzRateWidget} from './components/EzRateWidget.tsx';
import {HalftoneDotsBackground} from './components/HalftoneDotsBackground.tsx';
import {Header, type AppRoute} from './components/Header.tsx';
import {MobileNav} from './components/MobileNav.tsx';
import {PriceChartSection} from './components/PriceChartSection.tsx';
import {useOnlineStatus} from './hooks/useOnlineStatus.ts';
import {AdminPage} from './pages/AdminPage.tsx';
import {AssistantPage} from './pages/AssistantPage.tsx';
import {DashboardPage, type AlertPreferences} from './pages/DashboardPage.tsx';
import {AboutPage, NotFoundPage, PrivacyPage} from './pages/InfoPages.tsx';
import type {AssetType, PublicAssetPrice} from './types/market.ts';
import {formatPrice} from './utils/formatters.ts';
import {loadOfflineSnapshot, saveOfflineSnapshot} from './utils/offlineStorage.ts';

const VALID_ROUTES: AppRoute[] = [
  '/',
  '/charts',
  '/assistant',
  '/about',
  '/privacy',
  '/admin',
];

const THEME_STORAGE_KEY = 'nerkhnama_theme_v1';
const ALERT_PREFS_KEY = 'nerkhnama_alert_prefs_v1';

export default function App() {
  const isOnline = useOnlineStatus();

  const [route, setRoute] = useState<string>(() => {
    if (typeof window === 'undefined') return '/';
    return window.location.pathname || '/';
  });

  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    if (typeof window === 'undefined') return 'dark';
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'light' ? 'light' : 'dark';
  });

  const [alertPrefs, setAlertPrefs] = useState<AlertPreferences>(() => {
    try {
      const raw = localStorage.getItem(ALERT_PREFS_KEY);
      if (raw) return JSON.parse(raw) as AlertPreferences;
    } catch {
      // Ignore
    }
    return {notifyPriceChange: false, notifyAnomaly: true, channel: 'in_app'};
  });

  const [assets, setAssets] = useState<Record<AssetType, PublicAssetPrice | null>>({
    gold_18k: null,
    gold_mesghal: null,
    xau: null,
  });
  const [loading, setLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [staleWarning, setStaleWarning] = useState(false);
  const [serviceAvailable, setServiceAvailable] = useState(true);
  const [serviceError, setServiceError] = useState<string | null>(null);
  const [lastSuccessfulFetch, setLastSuccessfulFetch] = useState<string | null>(null);
  const [isOfflineSnapshot, setIsOfflineSnapshot] = useState(false);
  const [offlineSavedAt, setOfflineSavedAt] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [adminToken, setAdminToken] = useState<string | null>(null);

  const prevPricesRef = useRef<Record<AssetType, number | null>>({
    gold_18k: null,
    gold_mesghal: null,
    xau: null,
  });
  const prevIssueRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 3600);
  }, []);

  const triggerAlert = useCallback(
    (title: string, body: string) => {
      if (
        alertPrefs.channel === 'browser' &&
        typeof Notification !== 'undefined' &&
        Notification.permission === 'granted'
      ) {
        try {
          new Notification(title, {body, icon: '/pwa-192x192.png'});
          return;
        } catch {
          // Fallback to toast
        }
      }
      showToast(`${title}: ${body}`);
    },
    [alertPrefs.channel, showToast]
  );

  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  // Sync browser back/forward navigation
  useEffect(() => {
    const onPopState = () => {
      setRoute(window.location.pathname || '/');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const navigate = useCallback((nextRoute: AppRoute) => {
    if (window.location.pathname !== nextRoute) {
      window.history.pushState({}, '', nextRoute);
    }
    setRoute(nextRoute);
    window.scrollTo({top: 0, behavior: 'smooth'});
  }, []);

  const updateAlertPrefs = useCallback((next: AlertPreferences) => {
    setAlertPrefs(next);
    try {
      localStorage.setItem(ALERT_PREFS_KEY, JSON.stringify(next));
    } catch {
      // Ignore
    }
  }, []);

  const fetchLatestFromServer = useCallback(async () => {
    if (!navigator.onLine) {
      const cached = loadOfflineSnapshot();
      if (cached) {
        setAssets(cached.assets);
        setLastSuccessfulFetch(cached.lastSuccessfulFetch);
        setIsOfflineSnapshot(true);
        setOfflineSavedAt(cached.savedAtClientIso);
      }
      setLoading(false);
      return;
    }

    try {
      const priceRes = await fetch('/api/prices/latest');

      const priceJson = (await priceRes.json()) as {
        ok: boolean;
        assets: Record<AssetType, PublicAssetPrice | null>;
        staleWarning: boolean;
        lastSuccessfulFetch: string | null;
        serviceAvailable: boolean;
        error: string | null;
      };

      if (priceJson.ok) {
        // Optional user price change alerts
        if (alertPrefs.notifyPriceChange) {
          (['gold_18k', 'gold_mesghal', 'xau'] as AssetType[]).forEach((key) => {
            const incoming = priceJson.assets[key];
            const prevVal = prevPricesRef.current[key];
            if (incoming && prevVal !== null && incoming.referencePrice !== prevVal) {
              triggerAlert(
                `تغییر قیمت ${incoming.titleFa}`,
                `قیمت جدید: ${formatPrice(incoming.referencePrice, incoming.currency)} ${incoming.unitFa}`
              );
            }
          });
        }

        // Optional user anomaly/staleness alert on transition
        const hasIssue =
          priceJson.staleWarning ||
          !priceJson.serviceAvailable ||
          Object.values(priceJson.assets).some((a) => a && a.validationStatus !== 'APPROVED');
        if (alertPrefs.notifyAnomaly && hasIssue && !prevIssueRef.current) {
          triggerAlert(
            'هشدار وضعیت نرخ‌ها',
            !priceJson.serviceAvailable
              ? 'اختلال موقت در ارتباط با منبع نرخ‌ها؛ آخرین داده‌های معتبر نمایش داده می‌شوند.'
              : 'داده‌های قیمتی دارای تاخیر یا نیازمند بررسی هستند.'
          );
        }
        prevIssueRef.current = hasIssue;

        prevPricesRef.current = {
          gold_18k: priceJson.assets.gold_18k?.referencePrice ?? null,
          gold_mesghal: priceJson.assets.gold_mesghal?.referencePrice ?? null,
          xau: priceJson.assets.xau?.referencePrice ?? null,
        };

        setAssets(priceJson.assets);
        setStaleWarning(priceJson.staleWarning);
        setLastSuccessfulFetch(priceJson.lastSuccessfulFetch);
        setServiceAvailable(priceJson.serviceAvailable);
        setServiceError(priceJson.error);
        setIsOfflineSnapshot(false);
        setOfflineSavedAt(null);
        saveOfflineSnapshot(priceJson.assets, priceJson.lastSuccessfulFetch);
      }
    } catch {
      const cached = loadOfflineSnapshot();
      if (cached) {
        setAssets(cached.assets);
        setLastSuccessfulFetch(cached.lastSuccessfulFetch);
        setIsOfflineSnapshot(true);
        setOfflineSavedAt(cached.savedAtClientIso);
      }
      setServiceAvailable(false);
      setServiceError('ارتباط با سرور نرخ‌نما برقرار نشد.');
    } finally {
      setLoading(false);
    }
  }, [alertPrefs.notifyPriceChange, alertPrefs.notifyAnomaly, triggerAlert]);

  const handleManualRefresh = useCallback(async () => {
    if (!navigator.onLine) {
      showToast('در حالت آفلاین امکان دریافت قیمت زنده وجود ندارد.');
      return;
    }
    setIsRefreshing(true);
    try {
      const res = await fetch('/api/prices/refresh', {method: 'POST'});
      const json = (await res.json()) as {
        ok: boolean;
        fetchResult?: {error?: string; insertedCount?: number};
      };
      if (json.fetchResult?.error) {
        showToast(json.fetchResult.error);
      } else if (json.ok) {
        showToast('قیمت‌ها از منبع معتبر بروزرسانی شد.');
      } else {
        showToast('دریافت جدید ناموفق بود؛ آخرین داده‌های معتبر حفظ شدند.');
      }
      await fetchLatestFromServer();
    } catch {
      showToast('خطا در بروزرسانی دستی قیمت‌ها.');
    } finally {
      setIsRefreshing(false);
    }
  }, [fetchLatestFromServer, showToast]);

  // Initial load + 20s frontend poll + instant refresh upon reconnecting online
  useEffect(() => {
    void fetchLatestFromServer();
    const timer = setInterval(() => {
      if (navigator.onLine) {
        void fetchLatestFromServer();
      }
    }, 20000);
    return () => clearInterval(timer);
  }, [fetchLatestFromServer]);

  useEffect(() => {
    if (isOnline) {
      void fetchLatestFromServer();
    } else {
      const cached = loadOfflineSnapshot();
      if (cached) {
        setAssets(cached.assets);
        setLastSuccessfulFetch(cached.lastSuccessfulFetch);
        setIsOfflineSnapshot(true);
        setOfflineSavedAt(cached.savedAtClientIso);
      }
    }
  }, [isOnline, fetchLatestFromServer]);

  const isKnownRoute = VALID_ROUTES.includes(route as AppRoute);

  return (
    <div className="relative min-h-screen flex flex-col bg-[var(--nn-bg)] text-[var(--nn-cream)] pb-16 lg:pb-0 overflow-x-hidden">
      {/* Live Halftone Amber Dot Canvas Field */}
      <HalftoneDotsBackground theme={theme} />

      <div className="relative z-10 flex-1 flex flex-col">
        <Header
          currentRoute={route}
          onNavigate={navigate}
          theme={theme}
          onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
          onManualRefresh={() => void handleManualRefresh()}
          isRefreshing={isRefreshing}
          serviceConnected={serviceAvailable}
          isOnline={isOnline}
        />

        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
          {!isKnownRoute ? (
            <NotFoundPage onNavigate={navigate} />
          ) : route === '/' ? (
            <DashboardPage
              assets={assets}
              loading={loading}
              staleWarning={staleWarning}
              serviceAvailable={serviceAvailable}
              serviceError={serviceError}
              lastSuccessfulFetch={lastSuccessfulFetch}
              isOnline={isOnline}
              isOfflineSnapshot={isOfflineSnapshot}
              offlineSavedAt={offlineSavedAt}
              alertPrefs={alertPrefs}
              onUpdateAlertPrefs={updateAlertPrefs}
              onShowToast={showToast}
            />
          ) : route === '/charts' ? (
            <div className="space-y-6">
              <div>
                <h1 className="text-2xl font-extrabold text-[var(--nn-cream)]">
                  تحلیل و نمودار تاریخچه قیمت
                </h1>
                <p className="text-sm text-[var(--nn-mid)] mt-1">
                  بررسی روند واقعی تغییرات طلای ۱۸ عیار، مظنه آب‌شده و انس جهانی
                </p>
              </div>
              <PriceChartSection />
              <EzRateWidget widgetId="jkn0kuz8wsiu" />
            </div>
          ) : route === '/assistant' ? (
            <AssistantPage />
          ) : route === '/about' ? (
            <AboutPage />
          ) : route === '/privacy' ? (
            <PrivacyPage />
          ) : route === '/admin' ? (
            <AdminPage
              token={adminToken}
              onSetToken={setAdminToken}
              onShowToast={showToast}
              onDataMutated={fetchLatestFromServer}
            />
          ) : null}
        </main>

        {/* Solace-style Full-Width Warm Brown Glass Footer */}
        <div className="w-full max-w-7xl mx-auto px-4 sm:px-6 pb-6 pt-8 mt-auto">
          <footer className="rounded-[10px] glass-footer px-6 py-8 sm:px-12 sm:py-11 grid grid-cols-1 lg:grid-cols-[1fr_auto] gap-10">
            <div>
              <button
                type="button"
                onClick={() => navigate('/')}
                className="flex items-center gap-3 text-xl font-semibold tracking-tight text-[var(--nn-cream)]"
              >
                <BrandLogo className="w-9 h-9 shrink-0" />
                <span>نرخ‌نما</span>
              </button>

              <p className="mt-5 max-w-md text-sm leading-7 text-[var(--nn-soft)]">
                سامانه هوشمند رصد دقیق و شفاف نرخ طلای ۱۸ عیار، مظنه آب‌شده و انس جهانی با اعتبارسنجی فنی و بدون داده‌های ساختگی.
              </p>

              <p className="mt-7 text-xs text-[var(--nn-mid)] flex flex-wrap items-center gap-x-2 gap-y-1">
                <span>© نرخ‌نما ۱۴۰۵ (NerkhNama) · تمامی حقوق محفوظ است · منطقه زمانی Asia/Tehran</span>
                <span aria-hidden="true">·</span>
                <a
                  href="https://talasanj.info"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="hover:text-[var(--nn-cream)] underline decoration-[var(--nn-line)] underline-offset-4 transition-colors"
                >
                  قیمت‌ها از طلاسنج
                </a>
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-6 sm:gap-10 text-sm">
              <div>
                <h3 className="font-semibold text-[var(--nn-cream)] mb-3.5 text-[15px]">
                  بخش‌های سامانه
                </h3>
                <ul className="space-y-2.5 text-[14px] text-[var(--nn-mid)]">
                  <li>
                    <button
                      type="button"
                      onClick={() => navigate('/')}
                      className="hover:text-[var(--nn-cream)] transition-colors"
                    >
                      نرخ‌های لحظه‌ای
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={() => navigate('/charts')}
                      className="hover:text-[var(--nn-cream)] transition-colors"
                    >
                      نمودارهای واقعی
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={() => navigate('/assistant')}
                      className="hover:text-[var(--nn-cream)] transition-colors"
                    >
                      دستیار نرخ‌نما
                    </button>
                  </li>
                </ul>
              </div>

              <div>
                <h3 className="font-semibold text-[var(--nn-cream)] mb-3.5 text-[15px]">
                  شفافیت و قوانین
                </h3>
                <ul className="space-y-2.5 text-[14px] text-[var(--nn-mid)]">
                  <li>
                    <button
                      type="button"
                      onClick={() => navigate('/about')}
                      className="hover:text-[var(--nn-cream)] transition-colors"
                    >
                      درباره نرخ‌نما
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={() => navigate('/privacy')}
                      className="hover:text-[var(--nn-cream)] transition-colors"
                    >
                      حریم خصوصی
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={() => navigate('/admin')}
                      className="hover:text-[var(--nn-cream)] transition-colors"
                    >
                      پنل مدیریت
                    </button>
                  </li>
                </ul>
              </div>

              <div className="col-span-2 sm:col-span-1">
                <h3 className="font-semibold text-[var(--nn-cream)] mb-3.5 text-[15px]">
                  دارایی‌های تحت پایش
                </h3>
                <ul className="space-y-2.5 text-[14px] text-[var(--nn-mid)]">
                  <li>طلای ۱۸ عیار (تومان)</li>
                  <li>مظنه آب‌شده عیار ۱۷</li>
                  <li>انس جهانی (XAU/USD)</li>
                </ul>
              </div>
            </div>

            {/* Promotional Banner for AurumAI */}
            <div className="lg:col-span-2 pt-6 border-t border-[var(--nn-line)]">
              <a
                href="https://aurumai.ai.studio/"
                target="_blank"
                rel="noopener noreferrer"
                className="group flex flex-col sm:flex-row sm:items-center justify-between gap-4 rounded-lg glass-subtle px-5 py-4 hover:border-[#f89640]/45 transition-colors"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-sm font-bold text-[var(--nn-cream)]">
                    <span>پلتفرم تخصصی تحلیل XAUUSD با هوش مصنوعی — AurumAI</span>
                    <span className="text-[var(--nn-line)]" aria-hidden="true">
                      ·
                    </span>
                    <span dir="ltr" className="font-mono text-xs font-semibold text-[#c9580e] dark:text-[#ffd6aa]">
                      aurumai.ai.studio
                    </span>
                  </div>
                  <p className="text-xs leading-6 text-[var(--nn-mid)]">
                    تحلیل چندتایم‌فریمی و هوشمند انس جهانی طلا (XAU/USD) برای بررسی دقیق‌تر روندها و سناریوهای بازار.
                  </p>
                </div>

                <span className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#e26a18] group-hover:bg-[#f89640] text-[#050302] font-semibold px-4 py-2 text-xs transition-colors whitespace-nowrap shrink-0 min-h-[38px]">
                  <span>مشاهده تحلیل XAUUSD</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </span>
              </a>
            </div>
          </footer>
        </div>
      </div>

      <MobileNav currentRoute={route} onNavigate={navigate} />

      {toast && (
        <div
          role="status"
          className="fixed bottom-18 lg:bottom-6 left-4 right-4 sm:right-auto sm:w-96 z-50 rounded-[10px] glass-modal text-[var(--nn-cream)] px-4 py-3 text-xs font-medium"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
