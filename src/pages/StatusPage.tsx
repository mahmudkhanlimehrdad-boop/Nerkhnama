import {Activity, Database, RefreshCw, Server, Smartphone} from 'lucide-react';
import React, {useCallback, useEffect, useState} from 'react';
import type {AndroidWidgetPayload, ServiceStatusSummary} from '../types/market.ts';
import {formatTehranDateTime, toPersianDigits} from '../utils/formatters.ts';

interface HealthPayload extends ServiceStatusSummary {
  ok: boolean;
  serverTimeUtc: string;
}

interface StatusPageProps {
  token: string;
  onUnauthorized?: () => void;
}

export const StatusPage: React.FC<StatusPageProps> = ({token, onUnauthorized}) => {
  const [health, setHealth] = useState<HealthPayload | null>(null);
  const [widgetSample, setWidgetSample] = useState<AndroidWidgetPayload | null>(null);
  const [loading, setLoading] = useState(true);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const [hRes, pRes] = await Promise.all([
        fetch('/api/system/health', {
          headers: {Authorization: `Bearer ${token}`},
        }),
        fetch('/api/prices/latest'),
      ]);
      if (hRes.status === 401) {
        onUnauthorized?.();
        return;
      }
      const hJson = (await hRes.json()) as HealthPayload;
      const pJson = (await pRes.json()) as {widget?: AndroidWidgetPayload};
      if (hJson.ok) setHealth(hJson);
      if (pJson.widget) setWidgetSample(pJson.widget);
    } catch {
      // Keep previous
    } finally {
      setLoading(false);
    }
  }, [token, onUnauthorized]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-[var(--nn-cream)] flex items-center gap-2.5">
            <Activity className="w-6 h-6 text-[#f89640]" />
            <span>وضعیت سرویس‌ها و API داخلی</span>
          </h2>
          <p className="text-xs sm:text-sm text-[var(--nn-mid)] mt-1">
            پایش سلامت سرویس دریافت نرخ، بازرس هوشمند Gemini، پایگاه داده و خروجی استاندارد اپلیکیشن اندروید
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          className="inline-flex items-center gap-1.5 rounded-lg glass-subtle px-3.5 py-2 text-xs font-medium text-[var(--nn-cream)] hover:border-[rgba(255,214,170,0.32)] min-h-[40px] transition-colors"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>بروزرسانی وضعیت</span>
        </button>
      </div>

      {health && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {/* Price Service */}
          <div className="rounded-[10px] glass-panel p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-[var(--nn-cream)] flex items-center gap-2">
                <Server className="w-4 h-4 text-[#f89640]" />
                سرویس دریافت قیمت
              </span>
              <span
                className={`text-xs font-bold ${
                  health.priceService.status === 'OK'
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-[#c9580e] dark:text-[#f89640]'
                }`}
              >
                {health.priceService.status === 'OK' ? 'عملیاتی' : 'اختلال موقت'}
              </span>
            </div>
            <div className="text-xs text-[var(--nn-mid)] space-y-1.5">
              <div>
                آخرین دریافت موفق:{' '}
                <span className="font-mono-num text-[var(--nn-cream)]">
                  {formatTehranDateTime(health.priceService.lastSuccessfulFetch)}
                </span>
              </div>
              <div>
                بازه بروزرسانی خودکار:{' '}
                <span className="font-mono-num text-[var(--nn-soft)]">
                  {toPersianDigits(health.priceService.refreshIntervalSeconds)} ثانیه
                </span>
              </div>
              {health.priceService.lastError && (
                <div className="text-rose-600 dark:text-rose-400 pt-1">
                  خطای اخیر: {health.priceService.lastError}
                </div>
              )}
            </div>
          </div>

          {/* AI Service */}
          <div className="rounded-[10px] glass-panel p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-[var(--nn-cream)]">
                سرویس هوش مصنوعی (Gemini)
              </span>
              <span
                className={`text-xs font-bold ${
                  health.aiService.available
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-[#c9580e] dark:text-[#f89640]'
                }`}
              >
                {health.aiService.available ? 'متصل' : 'غیرفعال / قطع'}
              </span>
            </div>
            <div className="text-xs text-[var(--nn-mid)] space-y-1.5">
              <div>
                مدل فعال: <span className="font-mono-num text-[var(--nn-cream)]">{health.aiService.modelName}</span>
              </div>
              <div>
                تایید مدل در راه‌اندازی:{' '}
                {health.aiService.modelVerified ? 'تاییدشده' : 'تاییدنشده'}
              </div>
              <div>
                بازه بازرسی خودکار: هر{' '}
                <span className="font-mono-num text-[var(--nn-soft)]">
                  {toPersianDigits(Math.round((health.aiService.inspectionIntervalSeconds || 300) / 60))} دقیقه
                </span>
              </div>
              <div>
                سهمیه امروز: {toPersianDigits(health.aiService.dailyUsed)} از{' '}
                {toPersianDigits(health.aiService.dailyLimit)}
              </div>
            </div>
          </div>

          {/* Database */}
          <div className="rounded-[10px] glass-panel p-5 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-[var(--nn-cream)] flex items-center gap-2">
                <Database className="w-4 h-4 text-[#f89640]" />
                پایگاه داده SQLite
              </span>
              <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400">متصل</span>
            </div>
            <div className="text-xs text-[var(--nn-mid)] space-y-1.5 font-mono-num">
              <div>رکوردهای تاییدشده: {toPersianDigits(health.database.approvedCount)}</div>
              <div>رکوردهای نیازمند بررسی: {toPersianDigits(health.database.reviewCount)}</div>
              <div>رکوردهای ردشده: {toPersianDigits(health.database.rejectedCount)}</div>
            </div>
          </div>
        </div>
      )}

      {/* Internal REST API & Android Glance Widget Spec */}
      <section className="rounded-[10px] glass-panel p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Smartphone className="w-5 h-5 text-[#f89640]" />
          <h3 className="text-base font-bold text-[var(--nn-cream)]">
            آماده‌سازی API داخلی برای اپلیکیشن و ویجت اندروید (Kotlin / Jetpack Glance)
          </h3>
        </div>
        <p className="text-xs text-[var(--nn-mid)] leading-6">
          تمامی Endpointهای زیر داده‌های واقعی و تاییدشده را در قالب JSON استاندارد ارائه می‌کنند و فیلد اختصاصی <code dir="ltr" className="font-mono px-1 text-[var(--nn-cream)]">widget</code> در پاسخ <code dir="ltr" className="font-mono px-1 text-[var(--nn-cream)]">GET /api/prices/latest</code> مخصوص بروزرسانی سبک ویجت اندروید طراحی شده است.
        </p>

        <div dir="ltr" className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs font-mono">
          {[
            'GET /api/prices/latest',
            'GET /api/prices/history?asset=gold_18k&range=7d',
            'GET /api/prices/status',
            'GET /api/ai/status (Admin)',
            'GET /api/ai/history (Admin)',
            'POST /api/ai/inspect (Admin)',
            'POST /api/ai/reinspect (Admin)',
            'GET /api/system/health (Admin)',
          ].map((ep) => (
            <div
              key={ep}
              className="rounded-lg glass-subtle px-3.5 py-2.5 text-[var(--nn-cream)]"
            >
              {ep}
            </div>
          ))}
        </div>

        {widgetSample && (
          <div>
            <div className="text-xs font-semibold text-[var(--nn-soft)] mb-2">
              نمونه خروجی زنده بخش widget برای Android Glance:
            </div>
            <pre
              dir="ltr"
              className="rounded-lg bg-[#050302]/90 border border-[var(--nn-line)] text-[#ffd6aa] p-4 text-xs overflow-x-auto font-mono"
            >
              {JSON.stringify(widgetSample, null, 2)}
            </pre>
          </div>
        )}
      </section>
    </div>
  );
};
