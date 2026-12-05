import {Moon, RefreshCw, Sun, Wifi, WifiOff} from 'lucide-react';
import React, {useEffect, useState} from 'react';
import {getTehranClockParts} from '../utils/formatters.ts';
import {BrandLogo} from './BrandLogo.tsx';
import {PWAInstallButton} from './PWAInstallButton.tsx';

export type AppRoute =
  | '/'
  | '/charts'
  | '/assistant'
  | '/about'
  | '/privacy'
  | '/admin';

interface HeaderProps {
  currentRoute: string;
  onNavigate: (route: AppRoute) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onManualRefresh: () => void;
  isRefreshing: boolean;
  serviceConnected: boolean;
  isOnline: boolean;
}

const NAV_ITEMS: Array<{route: AppRoute; label: string}> = [
  {route: '/', label: 'نرخ‌ها'},
  {route: '/charts', label: 'نمودارها'},
  {route: '/assistant', label: 'دستیار'},
  {route: '/admin', label: 'مدیریت'},
];

export const Header: React.FC<HeaderProps> = ({
  currentRoute,
  onNavigate,
  theme,
  onToggleTheme,
  onManualRefresh,
  isRefreshing,
  serviceConnected,
  isOnline,
}) => {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const clock = getTehranClockParts(now);

  return (
    <header className="sticky top-0 z-40 glass-header">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="flex items-center gap-2.5 text-right focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f89640] rounded-lg"
          >
            <BrandLogo className="w-8 h-8 md:w-9 md:h-9 shrink-0" />
            <span className="text-base md:text-lg font-extrabold tracking-tight text-[var(--nn-cream)] whitespace-nowrap">
              نرخ‌نما
            </span>
          </button>

          <div className="hidden xl:flex items-center gap-2 text-xs text-[var(--nn-mid)] border-r border-[var(--nn-line)] pr-3 mr-1 whitespace-nowrap">
            <span className="font-mono-num text-[var(--nn-cream)] font-semibold">
              {clock.time}
            </span>
            <span aria-hidden="true">·</span>
            <span>{clock.date}</span>
          </div>
        </div>

        <nav className="hidden lg:flex items-center gap-6 text-sm font-medium">
          {NAV_ITEMS.map((item) => {
            const active = currentRoute === item.route;
            return (
              <button
                key={item.route}
                type="button"
                onClick={() => onNavigate(item.route)}
                className={`whitespace-nowrap shrink-0 py-1.5 border-b-2 transition-colors ${
                  active
                    ? 'border-[#f89640] text-[var(--nn-cream)] font-semibold'
                    : 'border-transparent text-[var(--nn-mid)] hover:text-[var(--nn-cream)]'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <div
            className="hidden sm:flex items-center gap-1.5 text-xs text-[var(--nn-mid)] px-2 whitespace-nowrap"
            title={
              !isOnline
                ? 'مرورگر در حالت آفلاین است'
                : serviceConnected
                ? 'متصل به سرویس نرخ‌نما'
                : 'اختلال موقت در سرویس دریافت قیمت'
            }
          >
            {isOnline && serviceConnected ? (
              <>
                <Wifi className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
                <span>سرویس متصل</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400" />
                <span>{!isOnline ? 'آفلاین' : 'اختلال سرویس'}</span>
              </>
            )}
          </div>

          <PWAInstallButton />

          <button
            type="button"
            onClick={onManualRefresh}
            disabled={isRefreshing || !isOnline}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg glass-subtle px-3 py-2 text-xs font-medium text-[var(--nn-cream)] hover:border-[rgba(255,214,170,0.32)] disabled:opacity-50 transition-colors min-h-[40px] min-w-[40px] whitespace-nowrap shrink-0"
            title="بروزرسانی دستی قیمت‌ها"
          >
            <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-[#f89640]' : ''}`} />
            <span className="hidden sm:inline">بروزرسانی</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center justify-center rounded-lg glass-subtle p-2 text-[var(--nn-cream)] hover:border-[rgba(255,214,170,0.32)] transition-colors min-h-[40px] min-w-[40px] shrink-0"
            aria-label={theme === 'dark' ? 'تغییر به حالت روشن' : 'تغییر به حالت تاریک'}
            title={theme === 'dark' ? 'حالت روشن' : 'حالت تاریک'}
          >
            {theme === 'dark' ? <Sun className="w-4 h-4 text-[#ffd6aa]" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>
      </div>
    </header>
  );
};
