import {AlertTriangle, Bell, BellRing, WifiOff} from 'lucide-react';
import React from 'react';
import {EzRateWidget} from '../components/EzRateWidget.tsx';
import {FaqSection} from '../components/FaqSection.tsx';
import {PriceCard} from '../components/PriceCard.tsx';
import {PriceChartSection} from '../components/PriceChartSection.tsx';
import type {AssetType, PublicAssetPrice} from '../types/market.ts';
import {formatTehranDateTime} from '../utils/formatters.ts';

export interface AlertPreferences {
  notifyPriceChange: boolean;
  notifyAnomaly: boolean;
  channel: 'in_app' | 'browser';
}

interface DashboardPageProps {
  assets: Record<AssetType, PublicAssetPrice | null>;
  loading: boolean;
  staleWarning: boolean;
  serviceAvailable: boolean;
  serviceError: string | null;
  lastSuccessfulFetch: string | null;
  isOnline: boolean;
  isOfflineSnapshot: boolean;
  offlineSavedAt: string | null;
  alertPrefs: AlertPreferences;
  onUpdateAlertPrefs: (next: AlertPreferences) => void;
  onShowToast: (msg: string) => void;
}

export const DashboardPage: React.FC<DashboardPageProps> = ({
  assets,
  loading,
  staleWarning,
  serviceAvailable,
  serviceError,
  lastSuccessfulFetch,
  isOnline,
  isOfflineSnapshot,
  offlineSavedAt,
  alertPrefs,
  onUpdateAlertPrefs,
  onShowToast,
}) => {
  const handleChannelChange = async (channel: 'in_app' | 'browser') => {
    if (channel === 'browser' && typeof Notification !== 'undefined') {
      if (Notification.permission === 'default') {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') {
          onShowToast('مجوز اعلان مرورگر صادر نشد؛ از اعلان درون‌برنامه‌ای استفاده می‌شود.');
          onUpdateAlertPrefs({...alertPrefs, channel: 'in_app'});
          return;
        }
      } else if (Notification.permission === 'denied') {
        onShowToast('اعلان مرورگر مسدود است؛ لطفاً از تنظیمات مرورگر فعال کنید.');
        return;
      }
    }
    onUpdateAlertPrefs({...alertPrefs, channel});
  };

  return (
    <div className="space-y-8">
      {/* Offline Banner */}
      {!isOnline && (
        <div
          role="status"
          className="rounded-[10px] glass-panel border-[#f89640]/40 p-4 flex items-start gap-3 text-sm text-[var(--nn-cream)]"
        >
          <WifiOff className="w-5 h-5 shrink-0 mt-0.5 text-[#f89640]" />
          <div>
            <div className="font-bold">حالت آفلاین فعال است — قیمت‌ها زنده نیستند</div>
            <p className="text-xs mt-1 text-[var(--nn-mid)]">
              ارتباط اینترنت برقرار نیست.{' '}
              {isOfflineSnapshot && offlineSavedAt
                ? `آخرین داده‌های معتبر ذخیره‌شده در تاریخ ${formatTehranDateTime(
                    offlineSavedAt
                  )} نمایش داده می‌شوند و پس از اتصال مجدد بروزرسانی خواهند شد.`
                : 'پس از برقراری اتصال اینترنت، قیمت‌های لحظه‌ای دریافت می‌شوند.'}
            </p>
          </div>
        </div>
      )}

      {/* Upstream Outage Warning */}
      {isOnline && !serviceAvailable && (
        <div
          role="alert"
          className="rounded-[10px] glass-panel border-[#f89640]/45 p-4 flex items-start gap-3 text-sm text-[var(--nn-cream)]"
        >
          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5 text-[#f89640]" />
          <div>
            <div className="font-bold">اختلال موقت در ارتباط با سرویس قیمت</div>
            <p className="text-xs mt-1 text-[var(--nn-mid)]">
              {serviceError ? `${serviceError} · ` : ''}
              {lastSuccessfulFetch
                ? `آخرین دریافت موفق: ${formatTehranDateTime(lastSuccessfulFetch)} — آخرین داده‌های معتبر تاییدشده حفظ شده‌اند.`
                : 'هنوز داده تاییدشده‌ای در سیستم ثبت نشده است.'}
            </p>
          </div>
        </div>
      )}

      {/* Hero Heading */}
      <section className="pt-1">
        <div className="relative overflow-hidden rounded-[14px] glass-hero px-5 py-5 sm:px-7 sm:py-6">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-12 -right-12 h-36 w-56 rounded-full bg-[#f89640]/15 blur-2xl"
          />
          <div className="relative">
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--nn-cream)] text-balance">
              {isOnline && serviceAvailable && !staleWarning
                ? 'نمای لحظه‌ای بازار طلا'
                : 'نمای بازار طلا (آخرین نرخ‌های معتبر)'}
            </h1>
            <p className="text-xs sm:text-sm text-[var(--nn-mid)] mt-2 leading-6 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>
                {isOnline && serviceAvailable && !staleWarning
                  ? 'قیمت‌های واقعی تاییدشده پس از اعتبارسنجی فنی'
                  : 'نمایش آخرین نرخ‌های تاییدشده همراه با زمان واقعی دریافت از منبع'}
              </span>
              {lastSuccessfulFetch && (
                <>
                  <span className="text-[var(--nn-line)]" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono-num text-xs text-[var(--nn-soft)]">
                    آخرین دریافت: {formatTehranDateTime(lastSuccessfulFetch)}
                  </span>
                </>
              )}
            </p>
          </div>
        </div>
      </section>

      {/* 3 Market Price Cards */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
        <PriceCard
          asset={assets.gold_18k}
          fallbackTitle="طلای ۱۸ عیار"
          fallbackSubtitle="هر گرم طلای عیار ۷۵۰"
          isOfflineSnapshot={isOfflineSnapshot}
          isLoading={loading}
          onShowToast={onShowToast}
        />
        <PriceCard
          asset={assets.gold_mesghal}
          fallbackTitle="مظنه آب‌شده"
          fallbackSubtitle="یک مثقال عیار ۱۷ (۷۰۵)"
          isOfflineSnapshot={isOfflineSnapshot}
          isLoading={loading}
          onShowToast={onShowToast}
        />
        <PriceCard
          asset={assets.xau}
          fallbackTitle="انس جهانی طلا"
          fallbackSubtitle="نرخ جهانی XAU/USD (اونس تروا)"
          isOfflineSnapshot={isOfflineSnapshot}
          isLoading={loading}
          onShowToast={onShowToast}
        />
      </section>

      {/* EZRate Moving Ticker Widget (below price cards) */}
      <section aria-label="نوار نرخ‌های لحظه‌ای EZRate">
        <EzRateWidget widgetId="jkn0kuz8wsiu" />
      </section>

      {/* Real Price Chart */}
      <PriceChartSection compact />

      {/* EZRate Market Cards Widget (below charts) */}
      <section aria-label="نرخ‌های تکمیلی EZRate">
        <EzRateWidget widgetId="akziexnnuptq" />
      </section>

      {/* User Notification Preferences */}
      <section className="rounded-[10px] glass-panel p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="flex items-start gap-3">
            {alertPrefs.notifyPriceChange || alertPrefs.notifyAnomaly ? (
              <BellRing className="w-5 h-5 text-[#f89640] shrink-0 mt-0.5" />
            ) : (
              <Bell className="w-5 h-5 text-[var(--nn-mid)] shrink-0 mt-0.5" />
            )}
            <div>
              <h2 className="text-base font-bold text-[var(--nn-cream)]">
                تنظیمات اعلان‌های کاربر
              </h2>
              <p className="text-xs text-[var(--nn-mid)] mt-0.5">
                اعلان اختیاری هنگام تغییر قیمت‌های تاییدشده یا هشدار وضعیت داده‌ها
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={alertPrefs.notifyPriceChange}
                onChange={(e) =>
                  onUpdateAlertPrefs({...alertPrefs, notifyPriceChange: e.target.checked})
                }
                className="rounded border-[var(--nn-glass-border)] accent-[#e26a18] w-4 h-4"
              />
              <span className="text-[var(--nn-soft)]">اعلان تغییر قیمت</span>
            </label>

            <label className="inline-flex items-center gap-2 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={alertPrefs.notifyAnomaly}
                onChange={(e) =>
                  onUpdateAlertPrefs({...alertPrefs, notifyAnomaly: e.target.checked})
                }
                className="rounded border-[var(--nn-glass-border)] accent-[#e26a18] w-4 h-4"
              />
              <span className="text-[var(--nn-soft)]">اعلان تغییر غیرعادی</span>
            </label>

            <div className="flex items-center gap-1 p-1 rounded-lg glass-subtle">
              <button
                type="button"
                onClick={() => void handleChannelChange('in_app')}
                className={`px-3 py-1.5 rounded-md transition-colors whitespace-nowrap ${
                  alertPrefs.channel === 'in_app'
                    ? 'bg-[#e26a18] text-[#050302] dark:bg-[#f89640]/20 dark:text-[#ffd6aa] dark:border dark:border-[#f89640]/35 font-semibold'
                    : 'text-[var(--nn-mid)] hover:text-[var(--nn-cream)]'
                }`}
              >
                اعلان درون‌برنامه
              </button>
              <button
                type="button"
                onClick={() => void handleChannelChange('browser')}
                className={`px-3 py-1.5 rounded-md transition-colors whitespace-nowrap ${
                  alertPrefs.channel === 'browser'
                    ? 'bg-[#e26a18] text-[#050302] dark:bg-[#f89640]/20 dark:text-[#ffd6aa] dark:border dark:border-[#f89640]/35 font-semibold'
                    : 'text-[var(--nn-mid)] hover:text-[var(--nn-cream)]'
                }`}
              >
                اعلان مرورگر
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Solace-inspired Glass FAQ Accordion */}
      <FaqSection />
    </div>
  );
};
