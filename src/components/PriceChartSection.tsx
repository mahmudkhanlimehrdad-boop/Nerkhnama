import {BarChart3, CalendarRange} from 'lucide-react';
import React, {useCallback, useEffect, useState} from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {AssetType, HistoryPoint} from '../types/market.ts';
import {
  formatPrice,
  formatTehranDateTime,
  formatTehranShortTime,
  toPersianDigits,
} from '../utils/formatters.ts';

interface PriceChartSectionProps {
  compact?: boolean;
}

const ASSET_TABS: Array<{id: AssetType; label: string; currency: string; unit: string}> = [
  {id: 'gold_18k', label: 'طلای ۱۸ عیار', currency: 'IRT', unit: 'تومان'},
  {id: 'gold_mesghal', label: 'مظنه آب‌شده', currency: 'IRT', unit: 'تومان'},
  {id: 'xau', label: 'انس جهانی', currency: 'USD', unit: 'دلار'},
];

const RANGE_TABS: Array<{id: '24h' | '7d' | '30d' | 'custom'; label: string}> = [
  {id: '24h', label: '۲۴ ساعت'},
  {id: '7d', label: '۷ روز'},
  {id: '30d', label: '۳۰ روز'},
  {id: 'custom', label: 'بازه دلخواه'},
];

export const PriceChartSection: React.FC<PriceChartSectionProps> = ({compact = false}) => {
  const [selectedAsset, setSelectedAsset] = useState<AssetType>('gold_18k');
  const [selectedRange, setSelectedRange] = useState<'24h' | '7d' | '30d' | 'custom'>('7d');
  const [customFrom, setCustomFrom] = useState(() => {
    const d = new Date(Date.now() - 14 * 24 * 3600 * 1000);
    return d.toISOString().slice(0, 10);
  });
  const [customTo, setCustomTo] = useState(() => new Date().toISOString().slice(0, 10));

  const [points, setPoints] = useState<HistoryPoint[]>([]);
  const [hasEnoughData, setHasEnoughData] = useState(true);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const activeAssetMeta = ASSET_TABS.find((a) => a.id === selectedAsset)!;

  const fetchHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        asset: selectedAsset,
        range: selectedRange,
      });
      if (selectedRange === 'custom') {
        params.set('from', `${customFrom}T00:00:00.000Z`);
        params.set('to', `${customTo}T23:59:59.999Z`);
      }

      const res = await fetch(`/api/prices/history?${params.toString()}`);
      const json = (await res.json()) as {
        ok: boolean;
        points?: HistoryPoint[];
        hasEnoughData?: boolean;
        message?: string;
        error?: string;
      };

      if (!res.ok || !json.ok) {
        throw new Error(json.error || 'خطا در دریافت تاریخچه قیمت');
      }

      setPoints(json.points ?? []);
      setHasEnoughData(Boolean(json.hasEnoughData));
      setMessage(json.message ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'خطا در بارگذاری نمودار');
      setPoints([]);
      setHasEnoughData(false);
    } finally {
      setLoading(false);
    }
  }, [selectedAsset, selectedRange, customFrom, customTo]);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  const chartData = points.map((p) => ({
    ...p,
    shortLabel: formatTehranShortTime(p.timestamp),
  }));

  return (
    <section className="rounded-[10px] glass-panel p-5 sm:p-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 mb-6">
        <div>
          <h2 className="text-lg font-bold text-[var(--nn-cream)] flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-[#f89640]" />
            <span>نمودار و تاریخچه واقعی قیمت</span>
          </h2>
          <p className="text-xs text-[var(--nn-mid)] mt-1">
            فقط رکوردهای تاییدشده (APPROVED) بدون هیچ‌گونه داده ساختگی در نمودار نمایش داده می‌شوند.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {/* Asset selector */}
          <div className="flex items-center gap-1 p-1 rounded-lg glass-subtle">
            {ASSET_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSelectedAsset(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                  selectedAsset === tab.id
                    ? 'bg-[#e26a18] text-[#050302] dark:bg-[#f89640]/20 dark:text-[#ffd6aa] dark:border dark:border-[#f89640]/35 font-semibold'
                    : 'text-[var(--nn-mid)] hover:text-[var(--nn-cream)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Range selector */}
          <div className="flex items-center gap-1 p-1 rounded-lg glass-subtle">
            {RANGE_TABS.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSelectedRange(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 min-h-[36px] ${
                  selectedRange === tab.id
                    ? 'bg-[#e26a18] text-[#050302] dark:bg-[#f89640]/20 dark:text-[#ffd6aa] dark:border dark:border-[#f89640]/35 font-semibold'
                    : 'text-[var(--nn-mid)] hover:text-[var(--nn-cream)]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {selectedRange === 'custom' && (
        <div className="mb-5 flex flex-wrap items-center gap-3 p-3 rounded-lg glass-subtle text-xs">
          <CalendarRange className="w-4 h-4 text-[#f89640]" />
          <label className="flex items-center gap-2 text-[var(--nn-soft)]">
            <span>از تاریخ:</span>
            <input
              type="date"
              value={customFrom}
              onChange={(e) => setCustomFrom(e.target.value)}
              className="rounded-lg glass-input px-2.5 py-1.5 font-mono-num"
            />
          </label>
          <label className="flex items-center gap-2 text-[var(--nn-soft)]">
            <span>تا تاریخ:</span>
            <input
              type="date"
              value={customTo}
              onChange={(e) => setCustomTo(e.target.value)}
              className="rounded-lg glass-input px-2.5 py-1.5 font-mono-num"
            />
          </label>
        </div>
      )}

      <div className={compact ? 'h-64' : 'h-80 sm:h-96'}>
        {loading ? (
          <div className="h-full flex items-center justify-center text-sm text-[var(--nn-mid)]">
            در حال بارگذاری تاریخچه واقعی...
          </div>
        ) : error ? (
          <div className="h-full flex items-center justify-center text-sm text-rose-600 dark:text-rose-400">
            {error}
          </div>
        ) : !hasEnoughData || chartData.length < 2 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 border border-dashed border-[var(--nn-glass-border)] rounded-lg">
            <p className="text-sm font-semibold text-[var(--nn-cream)]">
              {message || 'اطلاعات تاریخی کافی موجود نیست'}
            </p>
            <p className="text-xs text-[var(--nn-mid)] mt-1.5 max-w-md">
              در نرخ‌نما هیچ نقطه نمودار ساختگی تولید نمی‌شود. با ثبت رکوردهای تاییدشده بیشتر یا انتخاب بازه زمانی دیگر (مثلاً ۷ روز یا ۳۰ روز)، نمودار واقعی نمایش داده خواهد شد.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{top: 10, right: 12, left: 12, bottom: 0}}>
              <defs>
                <linearGradient id="amberAreaGradient" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#f89640" stopOpacity={0.38} />
                  <stop offset="95%" stopColor="#e26a18" stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255, 214, 170, 0.12)" />
              <XAxis
                dataKey="shortLabel"
                tick={{fontSize: 11, fill: '#b89678'}}
                tickLine={false}
                axisLine={false}
                minTickGap={24}
              />
              <YAxis
                domain={['auto', 'auto']}
                tick={{fontSize: 11, fill: '#b89678'}}
                tickLine={false}
                axisLine={false}
                width={78}
                tickFormatter={(val: number) =>
                  selectedAsset === 'xau'
                    ? toPersianDigits(val.toLocaleString('en-US'))
                    : toPersianDigits(Math.round(val / 1000).toLocaleString('en-US')) + ' هـ'
                }
              />
              <Tooltip
                content={({active, payload}) => {
                  if (!active || !payload || !payload.length) return null;
                  const pt = payload[0].payload as HistoryPoint;
                  return (
                    <div className="rounded-lg glass-modal px-3.5 py-2.5 text-xs">
                      <div className="font-bold text-[var(--nn-cream)] dark:text-[#ffd6aa] font-mono-num">
                        {formatPrice(pt.price, activeAssetMeta.currency)} {activeAssetMeta.unit}
                      </div>
                      <div className="text-[var(--nn-mid)] mt-1">
                        {formatTehranDateTime(pt.timestamp)}
                      </div>
                      <div className="text-[11px] text-emerald-600 dark:text-emerald-400 mt-0.5">
                        {pt.sourceType === 'live_db' ? 'رکورد لحظه‌ای تاییدشده' : 'رکورد روزانه تاییدشده'}
                      </div>
                    </div>
                  );
                }}
              />
              <Area
                type="monotone"
                dataKey="price"
                stroke="#f89640"
                strokeWidth={2.5}
                fillOpacity={1}
                fill="url(#amberAreaGradient)"
                activeDot={{r: 5, fill: '#ffd6aa', stroke: '#e26a18', strokeWidth: 2}}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      {!loading && chartData.length >= 2 && (
        <div className="mt-3 flex items-center justify-between text-xs text-[var(--nn-mid)]">
          <span>تعداد نقاط واقعی ثبت‌شده: {toPersianDigits(chartData.length)}</span>
          <span>واحد محور: {activeAssetMeta.unit}</span>
        </div>
      )}
    </section>
  );
};
