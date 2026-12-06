import {
  AlertCircle,
  CheckCircle2,
  Eye,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import React, {useCallback, useEffect, useState} from 'react';
import type {InspectionResult} from '../types/market.ts';
import {
  formatTehranDateTime,
  toPersianDigits,
  translateAssetName,
  translateValidationStatus,
} from '../utils/formatters.ts';

interface AiStatusPayload {
  enabled: boolean;
  available: boolean;
  modelName: string;
  modelVerified: boolean;
  dailyLimit: number;
  dailyUsed: number;
  inspectionIntervalSeconds: number;
  lastInspectionAt: string | null;
  lastError: string | null;
  auxiliaryConfigured?: boolean;
  auxiliaryModelName?: string;
  auxiliaryLastUsedAt?: string | null;
  auxiliaryLastError?: string | null;
  latestInspection: InspectionResult | null;
  recordCounts: {approved: number; review: number; rejected: number};
}

interface InspectorPageProps {
  token: string;
  onUnauthorized?: () => void;
  onRefreshPrices: () => Promise<void>;
  onShowToast: (msg: string) => void;
}

export const InspectorPage: React.FC<InspectorPageProps> = ({
  token,
  onUnauthorized,
  onRefreshPrices,
  onShowToast,
}) => {
  const [status, setStatus] = useState<AiStatusPayload | null>(null);
  const [history, setHistory] = useState<InspectionResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [modalReport, setModalReport] = useState<InspectionResult | null>(null);

  const loadData = useCallback(async () => {
    try {
      const headers = {Authorization: `Bearer ${token}`};
      const [statusRes, histRes] = await Promise.all([
        fetch('/api/ai/status', {headers}),
        fetch('/api/ai/history?limit=15', {headers}),
      ]);
      if (statusRes.status === 401 || histRes.status === 401) {
        onUnauthorized?.();
        return;
      }
      const statusJson = (await statusRes.json()) as AiStatusPayload & {ok: boolean};
      const histJson = (await histRes.json()) as {ok: boolean; items: InspectionResult[]};
      if (statusJson.ok) setStatus(statusJson);
      if (histJson.ok) setHistory(histJson.items ?? []);
    } catch {
      onShowToast('خطا در دریافت اطلاعات بازرسی هوشمند.');
    } finally {
      setLoading(false);
    }
  }, [token, onUnauthorized, onShowToast]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const runInspect = async (endpoint: '/api/ai/inspect' | '/api/ai/reinspect', label: string) => {
    setBusyAction(label);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {Authorization: `Bearer ${token}`},
      });
      if (res.status === 401) {
        onUnauthorized?.();
        return;
      }
      const json = (await res.json()) as {
        ok: boolean;
        skippedReason?: string;
        error?: string;
        result?: InspectionResult | null;
      };
      if (json.error) {
        onShowToast(`خطا: ${json.error}`);
      } else if (json.skippedReason === 'ALREADY_INSPECTED') {
        onShowToast('این رکورد قبلاً بازرسی شده است (برای بررسی مجدد از دکمه بازرسی مجدد استفاده کنید).');
      } else if (json.skippedReason === 'DAILY_LIMIT_REACHED') {
        onShowToast('سقف روزانه بازرسی هوشمند تکمیل شده است.');
      } else if (json.skippedReason === 'GEMINI_DISABLED') {
        onShowToast('بازرسی هوشمند در تنظیمات غیرفعال است.');
      } else {
        onShowToast('بازرسی هوشمند با موفقیت انجام شد.');
      }
      await loadData();
    } catch {
      onShowToast('ارتباط با سرویس بازرسی برقرار نشد.');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePriceUpdate = async () => {
    setBusyAction('price');
    await onRefreshPrices();
    await loadData();
    setBusyAction(null);
  };

  const latest = status?.latestInspection ?? null;
  const overallBadge = translateValidationStatus(latest?.overall_status);

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-xl font-extrabold text-[var(--nn-cream)] flex items-center gap-2.5">
            <ShieldCheck className="w-6 h-6 text-[#f89640]" />
            <span>بازرسی هوشمند (NerkhNama AI Inspector)</span>
          </h2>
          <p className="text-xs sm:text-sm text-[var(--nn-mid)] mt-1">
            پایش خودکار ناهنجاری‌ها، تطبیق واحد تومان و ریال و بررسی سازگاری داده‌های قیمتی با کمک Gemini
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void runInspect('/api/ai/inspect', 'inspect')}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-[#e26a18] hover:bg-[#f89640] text-[#050302] font-semibold px-4 py-2 text-xs transition-colors min-h-[40px] disabled:opacity-50"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>{busyAction === 'inspect' ? 'در حال بررسی...' : 'بررسی دستی'}</span>
          </button>

          <button
            type="button"
            onClick={() => void runInspect('/api/ai/reinspect', 'reinspect')}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-2 rounded-lg glass-subtle px-4 py-2 text-xs font-medium text-[var(--nn-cream)] hover:border-[rgba(255,214,170,0.32)] transition-colors min-h-[40px] disabled:opacity-50"
          >
            <RotateCcw className={`w-4 h-4 ${busyAction === 'reinspect' ? 'animate-spin' : ''}`} />
            <span>بازرسی مجدد</span>
          </button>

          <button
            type="button"
            onClick={() => void handlePriceUpdate()}
            disabled={busyAction !== null}
            className="inline-flex items-center gap-2 rounded-lg glass-subtle px-4 py-2 text-xs font-medium text-[var(--nn-cream)] hover:border-[rgba(255,214,170,0.32)] transition-colors min-h-[40px] disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${busyAction === 'price' ? 'animate-spin' : ''}`} />
            <span>بروزرسانی قیمت</span>
          </button>

          {latest && (
            <button
              type="button"
              onClick={() => setModalReport(latest)}
              className="inline-flex items-center gap-2 rounded-lg glass-subtle px-4 py-2 text-xs font-medium text-[var(--nn-cream)] hover:border-[rgba(255,214,170,0.32)] transition-colors min-h-[40px]"
            >
              <Eye className="w-4 h-4" />
              <span>مشاهده گزارش کامل</span>
            </button>
          )}
        </div>
      </div>

      {/* Summary KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="rounded-[10px] glass-panel p-4">
          <div className="text-xs text-[var(--nn-mid)]">وضعیت کلی آخرین بازرسی</div>
          <div
            className={`mt-2 text-lg font-extrabold ${
              overallBadge.tone === 'emerald'
                ? 'text-emerald-600 dark:text-emerald-400'
                : overallBadge.tone === 'amber'
                ? 'text-[#c9580e] dark:text-[#f89640]'
                : overallBadge.tone === 'rose'
                ? 'text-rose-600 dark:text-rose-400'
                : 'text-[var(--nn-mid)]'
            }`}
          >
            {latest ? overallBadge.label : 'ثبت نشده'}
          </div>
          {latest && (
            <div className="text-xs text-[var(--nn-mid)] mt-1 font-mono-num">
              اطمینان: {toPersianDigits(latest.confidence)}٪
            </div>
          )}
        </div>

        <div className="rounded-[10px] glass-panel p-4">
          <div className="text-xs text-[var(--nn-mid)]">رکوردهای تاییدشده</div>
          <div className="mt-2 text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 font-mono-num">
            {toPersianDigits(status?.recordCounts.approved ?? 0)}
          </div>
          <div className="text-xs text-[var(--nn-mid)] mt-1">APPROVED</div>
        </div>

        <div className="rounded-[10px] glass-panel p-4">
          <div className="text-xs text-[var(--nn-mid)]">نیازمند بررسی</div>
          <div className="mt-2 text-2xl font-extrabold text-[#c9580e] dark:text-[#f89640] font-mono-num">
            {toPersianDigits(status?.recordCounts.review ?? 0)}
          </div>
          <div className="text-xs text-[var(--nn-mid)] mt-1">REVIEW</div>
        </div>

        <div className="rounded-[10px] glass-panel p-4">
          <div className="text-xs text-[var(--nn-mid)]">داده‌های ردشده</div>
          <div className="mt-2 text-2xl font-extrabold text-rose-600 dark:text-rose-400 font-mono-num">
            {toPersianDigits(status?.recordCounts.rejected ?? 0)}
          </div>
          <div className="text-xs text-[var(--nn-mid)] mt-1">REJECTED</div>
        </div>

        <div className="col-span-2 lg:col-span-1 rounded-[10px] glass-panel p-4">
          <div className="text-xs text-[var(--nn-mid)]">زمان آخرین بازرسی</div>
          <div className="mt-2 text-xs font-semibold text-[var(--nn-cream)] font-mono-num leading-6">
            {status?.lastInspectionAt ? formatTehranDateTime(status.lastInspectionAt) : 'هنوز انجام نشده'}
          </div>
          <div className="text-[11px] text-[var(--nn-mid)] mt-1">
            سهمیه امروز: {toPersianDigits(status?.dailyUsed ?? 0)} / {toPersianDigits(status?.dailyLimit ?? 0)} · دوره:{' '}
            {toPersianDigits(Math.round((status?.inspectionIntervalSeconds ?? 300) / 60))} دقیقه
          </div>
        </div>
      </div>

      {/* Gemini / Auxiliary AI Error Notice */}
      {status && (!status.available || status.lastError) && (
        <div className="rounded-[10px] glass-panel border-[#f89640]/45 p-4 text-xs text-[var(--nn-cream)] flex items-center gap-2.5">
          <AlertCircle className="w-4 h-4 shrink-0 text-[#f89640]" />
          <span>
            {!status.enabled
              ? 'بازرس هوشمند در تنظیمات غیرفعال است. نمایش قیمت‌های تاییدشده بدون وقفه ادامه دارد.'
              : status.auxiliaryConfigured && status.lastError
              ? `Gemini با محدودیت یا خطا مواجه شد (${status.lastError})؛ بازرسی از طریق ایجینت کمکی (${status.auxiliaryModelName || 'experiential-small-model'}) پشتیبانی می‌شود.`
              : status.lastError || 'سرویس هوش مصنوعی در دسترس نیست؛ اعتبارسنجی قطعی همچنان فعال است.'}
          </span>
        </div>
      )}

      {/* Latest AI Persian Report & Per-Asset Checks */}
      {loading ? (
        <div className="rounded-[10px] glass-panel p-8 text-center text-sm text-[var(--nn-mid)]">
          در حال بارگذاری گزارش‌های بازرسی...
        </div>
      ) : latest ? (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-[10px] glass-panel p-6 space-y-5">
            <div>
              <h3 className="text-base font-bold text-[var(--nn-cream)]">
                گزارش تحلیلی فارسی ({latest.model_name})
              </h3>
              <p className="mt-2 text-sm leading-7 text-[var(--nn-soft)]">
                {latest.summary}
              </p>
            </div>

            <div className="border-t border-[var(--nn-line)] pt-4">
              <h4 className="text-sm font-bold text-[var(--nn-cream)] mb-3">
                وضعیت تفکیکی دارایی‌ها
              </h4>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {latest.checks.map((chk) => {
                  const st = translateValidationStatus(chk.status);
                  return (
                    <div
                      key={chk.price_type}
                      className="rounded-lg glass-subtle p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <span className="text-xs font-bold text-[var(--nn-cream)]">
                          {translateAssetName(chk.price_type)}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-bold ${
                            st.tone === 'emerald'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : st.tone === 'amber'
                              ? 'text-[#c9580e] dark:text-[#f89640]'
                              : 'text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {st.tone === 'emerald' ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <ShieldAlert className="w-3.5 h-3.5" />
                          )}
                          {st.label}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--nn-mid)] leading-5">
                        {chk.explanation}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="rounded-[10px] glass-panel p-6 space-y-5">
            <div>
              <h3 className="text-sm font-bold text-[var(--nn-cream)] mb-2">
                مشکلات و ناهنجاری‌های شناسایی‌شده
              </h3>
              {latest.anomalies.length === 0 ? (
                <p className="text-xs text-emerald-600 dark:text-emerald-400">
                  مورد غیرعادی یا ناهنجاری فنی گزارش نشده است.
                </p>
              ) : (
                <ul className="space-y-1.5 text-xs text-[#c9580e] dark:text-[#ffd6aa] list-disc list-inside">
                  {latest.anomalies.map((a, idx) => (
                    <li key={idx}>{a}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border-t border-[var(--nn-line)] pt-4">
              <h3 className="text-sm font-bold text-[var(--nn-cream)] mb-2">
                پیشنهادهای بررسی
              </h3>
              {latest.recommendations.length === 0 ? (
                <p className="text-xs text-[var(--nn-mid)]">
                  اقدام اضافی مورد نیاز نیست.
                </p>
              ) : (
                <ul className="space-y-1.5 text-xs text-[var(--nn-soft)] list-disc list-inside">
                  {latest.recommendations.map((r, idx) => (
                    <li key={idx}>{r}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border-t border-[var(--nn-line)] pt-4 text-xs text-[var(--nn-mid)]">
              مدل بازرس: <span className="font-mono-num">{latest.model_name}</span>
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-[10px] glass-panel p-8 text-center text-sm text-[var(--nn-mid)]">
          هنوز گزارش بازرسی هوش مصنوعی ثبت نشده است. دکمه «بررسی دستی» را بزنید.
        </div>
      )}

      {/* Inspection History */}
      <section className="rounded-[10px] glass-panel p-5 sm:p-6">
        <h3 className="text-base font-bold text-[var(--nn-cream)] mb-4">
          تاریخچه بازرسی‌ها
        </h3>
        {history.length === 0 ? (
          <p className="text-xs text-[var(--nn-mid)]">سابقه‌ای ثبت نشده است.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-right">
              <thead>
                <tr className="border-b border-[var(--nn-line)] text-[var(--nn-mid)]">
                  <th className="py-2.5 pl-4 font-medium">زمان بررسی</th>
                  <th className="py-2.5 px-4 font-medium">وضعیت</th>
                  <th className="py-2.5 px-4 font-medium">اطمینان</th>
                  <th className="py-2.5 px-4 font-medium">خلاصه گزارش</th>
                  <th className="py-2.5 pr-4 font-medium">جزئیات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--nn-line)]">
                {history.map((item) => {
                  const st = translateValidationStatus(item.overall_status);
                  return (
                    <tr key={item.id ?? item.checked_at} className="hover:bg-[var(--nn-glass-subtle)]">
                      <td className="py-3 pl-4 font-mono-num whitespace-nowrap text-[var(--nn-soft)]">
                        {formatTehranDateTime(item.checked_at)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap font-semibold">
                        <span
                          className={
                            st.tone === 'emerald'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : st.tone === 'amber'
                              ? 'text-[#c9580e] dark:text-[#f89640]'
                              : 'text-rose-600 dark:text-rose-400'
                          }
                        >
                          {st.label}
                        </span>
                      </td>
                      <td className="py-3 px-4 font-mono-num whitespace-nowrap text-[var(--nn-cream)]">
                        {toPersianDigits(item.confidence)}٪
                      </td>
                      <td className="py-3 px-4 text-[var(--nn-soft)] max-w-md truncate">
                        {item.summary}
                      </td>
                      <td className="py-3 pr-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => setModalReport(item)}
                          className="text-[#c9580e] dark:text-[#ffd6aa] hover:underline font-medium"
                        >
                          مشاهده
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Full Report Modal */}
      {modalReport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-[10px] glass-modal p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-[var(--nn-line)] pb-3">
              <h3 className="text-base font-bold text-[var(--nn-cream)]">
                گزارش کامل بازرسی هوشمند
              </h3>
              <button
                type="button"
                onClick={() => setModalReport(null)}
                className="p-2 rounded-lg text-[var(--nn-mid)] hover:text-[var(--nn-cream)]"
                aria-label="بستن"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-[var(--nn-mid)] flex flex-wrap gap-4">
              <span>زمان: {formatTehranDateTime(modalReport.checked_at)}</span>
              <span>مدل: {modalReport.model_name}</span>
              <span>اطمینان: {toPersianDigits(modalReport.confidence)}٪</span>
            </div>
            <p className="text-sm text-[var(--nn-soft)] leading-7">
              {modalReport.summary}
            </p>
            <pre
              dir="ltr"
              className="rounded-lg bg-[#050302]/90 border border-[var(--nn-line)] text-[#ffd6aa] p-4 text-xs overflow-x-auto font-mono"
            >
              {JSON.stringify(modalReport, null, 2)}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
