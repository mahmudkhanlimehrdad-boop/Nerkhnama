import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Share2,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import React, {useState} from 'react';
import type {PublicAssetPrice} from '../types/market.ts';
import {
  formatPercent,
  formatPrice,
  formatTehranDateTime,
  translateValidationStatus,
} from '../utils/formatters.ts';

interface PriceCardProps {
  asset: PublicAssetPrice | null;
  fallbackTitle: string;
  fallbackSubtitle: string;
  isOfflineSnapshot?: boolean;
  isLoading?: boolean;
  onShowToast: (msg: string) => void;
}

export const PriceCard: React.FC<PriceCardProps> = ({
  asset,
  fallbackTitle,
  fallbackSubtitle,
  isOfflineSnapshot = false,
  isLoading = false,
  onShowToast,
}) => {
  const [copied, setCopied] = useState(false);

  if (isLoading && !asset) {
    return (
      <div className="rounded-[10px] glass-panel p-6 animate-pulse">
        <div className="h-5 w-32 bg-[var(--nn-glass-subtle)] rounded mb-2" />
        <div className="h-3.5 w-44 bg-[var(--nn-glass-subtle)] rounded mb-6" />
        <div className="h-9 w-48 bg-[var(--nn-glass-subtle)] rounded mb-5" />
        <div className="h-16 w-full bg-[var(--nn-glass-subtle)] rounded-lg" />
      </div>
    );
  }

  if (!asset) {
    return (
      <div className="rounded-[10px] glass-panel p-6 flex flex-col justify-between">
        <div>
          <h2 className="text-lg font-bold text-[var(--nn-cream)]">{fallbackTitle}</h2>
          <p className="text-xs text-[var(--nn-mid)] mt-1">{fallbackSubtitle}</p>
        </div>
        <div className="my-8 py-4 text-center text-sm text-[var(--nn-mid)] border-y border-[var(--nn-line)]">
          داده تاییدشده‌ای برای این دارایی دریافت نشده است
        </div>
        <div className="text-xs text-[var(--nn-mid)]">در انتظار دریافت از منبع معتبر</div>
      </div>
    );
  }

  const effectiveChange = asset.changePct ?? asset.computedChangePct;
  const isUp = effectiveChange !== null && effectiveChange > 0;
  const isDown = effectiveChange !== null && effectiveChange < 0;
  const statusInfo = translateValidationStatus(asset.validationStatus);

  const showBuySell =
    asset.assetType !== 'xau' &&
    asset.pricingMode !== 'hidden' &&
    asset.buyPrice !== null &&
    asset.sellPrice !== null;

  const pricingModeLabel =
    asset.pricingMode === 'api'
      ? 'دریافتی از API'
      : asset.pricingMode === 'calculated'
        ? 'محاسباتی'
        : null;

  const isLiveQuote =
    !isOfflineSnapshot && !asset.isStale && asset.providerStatus !== 'OFFLINE' && asset.isLive !== false;

  const buySellShareBlock = showBuySell
    ? `\nقیمت خرید: ${formatPrice(asset.buyPrice!, asset.currency)} ${asset.unitFa}\nقیمت فروش: ${formatPrice(asset.sellPrice!, asset.currency)} ${asset.unitFa}${pricingModeLabel ? ` (${pricingModeLabel})` : ''}`
    : '';

  const shareText = `${asset.titleFa} (${asset.subtitleFa})\nقیمت مرجع: ${formatPrice(
    asset.referencePrice,
    asset.currency
  )} ${asset.unitFa}${buySellShareBlock}\nتغییر: ${formatPercent(effectiveChange)}\nبروزرسانی: ${formatTehranDateTime(
    asset.sourceTimestamp
  )}\nمنبع نمایش: نرخ‌نما`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      onShowToast(`قیمت ${asset.titleFa} کپی شد.`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onShowToast('امکان دسترسی به کلیپ‌بورد وجود ندارد.');
    }
  };

  const handleShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: `نرخ‌نما | ${asset.titleFa}`,
          text: shareText,
        });
        return;
      } catch {
        // Fallback to copy
      }
    }
    await handleCopy();
  };

  return (
    <article className="group rounded-[10px] glass-panel p-5 sm:p-6 flex flex-col justify-between transition-[border-color,transform] duration-200 hover:border-[rgba(255,214,170,0.34)]">
      <div>
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[var(--nn-cream)]">{asset.titleFa}</h2>
            <p className="text-xs text-[var(--nn-mid)] mt-0.5">{asset.subtitleFa}</p>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="p-2 rounded-lg text-[var(--nn-mid)] hover:bg-[var(--nn-glass-subtle)] hover:text-[var(--nn-cream)] transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center"
              title="کپی قیمت"
              aria-label={`کپی قیمت ${asset.titleFa}`}
            >
              {copied ? (
                <Check className="w-4 h-4 text-emerald-500 dark:text-emerald-400" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleShare()}
              className="p-2 rounded-lg text-[var(--nn-mid)] hover:bg-[var(--nn-glass-subtle)] hover:text-[var(--nn-cream)] transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center"
              title="اشتراک‌گذاری قیمت"
              aria-label={`اشتراک‌گذاری ${asset.titleFa}`}
            >
              <Share2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Reference Price (Primary Display) */}
        <div className="mt-5">
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-xs font-medium text-[var(--nn-mid)]">
              {asset.assetType === 'xau' ? 'قیمت جهانی (XAU/USD)' : 'قیمت مرجع'}
            </span>
            {asset.pricingSourceLabel && (
              <span className="text-[11px] text-[var(--nn-mid)]">
                منبع: <span className="text-[var(--nn-soft)]">{asset.pricingSourceLabel}</span>
              </span>
            )}
          </div>
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--nn-cream)] dark:text-[#ffd6aa] font-mono-num">
              {formatPrice(asset.referencePrice, asset.currency)}
            </span>
            <span className="text-xs font-semibold text-[var(--nn-soft)]">
              {asset.assetType === 'xau' ? 'دلار / اونس تروا' : asset.unitFa}
            </span>
          </div>

          <div className="mt-2 flex items-center gap-2 text-xs">
            <span
              className={`inline-flex items-center gap-1 font-semibold font-mono-num ${
                isUp
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : isDown
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-[var(--nn-mid)]'
              }`}
            >
              {isUp ? (
                <TrendingUp className="w-3.5 h-3.5" />
              ) : isDown ? (
                <TrendingDown className="w-3.5 h-3.5" />
              ) : null}
              <span>{formatPercent(effectiveChange)}</span>
            </span>
            <span className="text-[var(--nn-line)]" aria-hidden="true">
              ·
            </span>
            <span className="text-[var(--nn-mid)]">نسبت به رکورد قبلی</span>
          </div>
        </div>

        {/* Smart Buy / Sell Section for 18K and Mesghal */}
        {showBuySell && (
          <div className="mt-5 pt-4 border-t border-[var(--nn-line)] grid grid-cols-2 gap-4">
            <div>
              <div className="text-xs text-[var(--nn-mid)]">قیمت خرید</div>
              <div className="mt-1 text-sm sm:text-base font-bold text-emerald-700 dark:text-emerald-400 font-mono-num">
                {formatPrice(asset.buyPrice!, asset.currency)} {asset.unitFa}
              </div>
            </div>
            <div>
              <div className="text-xs text-[var(--nn-mid)]">قیمت فروش</div>
              <div className="mt-1 text-sm sm:text-base font-bold text-[#c9580e] dark:text-[#ffd6aa] font-mono-num">
                {formatPrice(asset.sellPrice!, asset.currency)} {asset.unitFa}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Footer Metadata (Clean unboxed typography, no pill clutter) */}
      <div className="mt-5 pt-4 border-t border-[var(--nn-line)] space-y-2 text-xs">
        {pricingModeLabel && showBuySell && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-[var(--nn-mid)]">نوع قیمت خرید و فروش:</span>
            <span
              className={`font-semibold ${
                asset.pricingMode === 'api'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-[var(--nn-cream)] dark:text-[#ffd6aa]'
              }`}
            >
              {pricingModeLabel}
            </span>
          </div>
        )}

        <div className="flex items-center justify-between gap-2 text-[var(--nn-mid)]">
          <span className="inline-flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 shrink-0" />
            <span>آخرین بروزرسانی:</span>
          </span>
          <span className="font-mono-num text-[var(--nn-soft)] truncate">
            {formatTehranDateTime(asset.sourceTimestamp)}
          </span>
        </div>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[var(--nn-mid)]">وضعیت اعتبار داده:</span>
          <span
            className={`inline-flex items-center gap-1 font-semibold ${
              statusInfo.tone === 'emerald'
                ? 'text-emerald-600 dark:text-emerald-400'
                : statusInfo.tone === 'amber'
                ? 'text-[#c9580e] dark:text-[#f89640]'
                : 'text-rose-600 dark:text-rose-400'
            }`}
          >
            {statusInfo.tone === 'emerald' ? (
              <CheckCircle2 className="w-3.5 h-3.5" />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5" />
            )}
            <span>{statusInfo.label}</span>
          </span>
        </div>

        {!isLiveQuote && (
          <div className="flex items-center gap-1.5 text-[#c9580e] dark:text-[#f89640] pt-1">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isOfflineSnapshot
                ? 'آخرین نرخ معتبر ذخیره‌شده (آفلاین — غیرلحظه‌ای)'
                : 'آخرین نرخ معتبر دریافت‌شده (عدم بروزرسانی لحظه‌ای)'}
            </span>
          </div>
        )}
      </div>
    </article>
  );
};
