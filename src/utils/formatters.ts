import type {ValidationStatus} from '../types/market.ts';

const persianDigits = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];

export function toPersianDigits(input: string | number): string {
  return String(input).replace(/\d/g, (d) => persianDigits[Number(d)]);
}

export function formatPrice(value: number | null | undefined, currency: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return 'اطلاعات موجود نیست';
  }

  if (currency.toUpperCase() === 'USD') {
    const formatted = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
    return toPersianDigits(formatted);
  }

  const rounded = Math.round(value);
  const formatted = new Intl.NumberFormat('en-US').format(rounded);
  return toPersianDigits(formatted);
}

export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return '—';
  }
  const sign = value > 0 ? '+' : value < 0 ? '−' : '';
  const abs = Math.abs(value).toFixed(2);
  return `${sign}${toPersianDigits(abs)}٪`;
}

export function formatTehranDateTime(iso: string | null | undefined): string {
  if (!iso) return 'نامشخص';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'نامشخص';

  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

export function formatTehranShortTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';

  return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: 'Asia/Tehran',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function getTehranClockParts(now: Date): {
  time: string;
  date: string;
  weekday: string;
} {
  const time = new Intl.DateTimeFormat('fa-IR', {
    timeZone: 'Asia/Tehran',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(now);

  const date = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(now);

  const weekday = new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
    timeZone: 'Asia/Tehran',
    weekday: 'long',
  }).format(now);

  return {time, date, weekday};
}

export function translateValidationStatus(status: ValidationStatus | string | null | undefined): {
  label: string;
  tone: 'emerald' | 'amber' | 'rose' | 'slate';
} {
  switch (status) {
    case 'APPROVED':
      return {label: 'تاییدشده', tone: 'emerald'};
    case 'REVIEW':
      return {label: 'نیازمند بررسی', tone: 'amber'};
    case 'REJECTED':
      return {label: 'ردشده', tone: 'rose'};
    default:
      return {label: 'در انتظار بررسی', tone: 'slate'};
  }
}

export function translateAssetName(assetType: string): string {
  switch (assetType) {
    case 'gold_18k':
      return 'طلای ۱۸ عیار (هر گرم)';
    case 'gold_mesghal':
      return 'مظنه آب‌شده (مثقال عیار ۱۷)';
    case 'xau':
      return 'انس جهانی طلا (XAU/USD)';
    default:
      return assetType;
  }
}
