import {ArrowRight, Lock, ShieldCheck} from 'lucide-react';
import React from 'react';
import type {AppRoute} from '../components/Header.tsx';

export const AboutPage: React.FC = () => (
  <article className="max-w-3xl mx-auto rounded-[10px] glass-panel p-6 sm:p-8 space-y-5">
    <div className="flex items-center gap-2.5">
      <ShieldCheck className="w-6 h-6 text-[#f89640]" />
      <h1 className="text-2xl font-extrabold text-[var(--nn-cream)]">درباره نرخ‌نما</h1>
    </div>
    <p className="text-sm leading-8 text-[var(--nn-soft)]">
      <strong>نرخ‌نما (NerkhNama)</strong> یک وب‌اپلیکیشن تخصصی برای پایش دقیق، شفاف و لحظه‌ای نرخ‌های کلیدی بازار طلا شامل طلای ۱۸ عیار، مظنه آب‌شده (یک مثقال عیار ۱۷) و انس جهانی طلا (XAU/USD) است.
    </p>
    <p className="text-sm leading-8 text-[var(--nn-soft)]">
      اصل بنیادین نرخ‌نما، <strong>صداقت و شفافیت مطلق داده</strong> است: هیچ قیمت مرجع یا تاریخچه‌ای در این سامانه حدس زده نمی‌شود. اگر منبع قیمت نرخ خرید و فروش مستقل ارائه دهد همان نرخ با برچسب «دریافتی از API» نمایش داده می‌شود و در غیر این صورت، بر اساس حاشیه خرید و فروش تنظیم‌شده در پنل مدیریت با برچسب «محاسباتی» به تومان محاسبه و اعلام می‌گردد.
    </p>
    <p className="text-sm leading-8 text-[var(--nn-soft)]">
      تمامی داده‌ها پیش از ذخیره و نمایش، ابتدا توسط موتور اعتبارسنجی ریاضی و فنی بررسی شده و سپس توسط سامانه بازرسی هوشمند برای تشخیص خطای واحد، تغییرات غیرعادی و ناسازگاری‌های آماری پایش می‌شوند.
    </p>
  </article>
);

export const PrivacyPage: React.FC = () => (
  <article className="max-w-3xl mx-auto rounded-[10px] glass-panel p-6 sm:p-8 space-y-5">
    <div className="flex items-center gap-2.5">
      <Lock className="w-6 h-6 text-[#f89640]" />
      <h1 className="text-2xl font-extrabold text-[var(--nn-cream)]">
        حریم خصوصی و امنیت داده‌ها
      </h1>
    </div>
    <ul className="space-y-3 text-sm leading-7 text-[var(--nn-soft)] list-disc list-inside">
      <li>
        نرخ‌نما برای نمایش قیمت‌های عمومی نیازی به ثبت‌نام، اطلاعات هویتی یا دسترسی به موقعیت مکانی کاربر ندارد.
      </li>
      <li>
        تمامی ارتباطات با سرویس‌های قیمت و هوش مصنوعی در سرور Backend انجام می‌شود و هیچ کلید امنیتی در مرورگر کاربر قرار نمی‌گیرد.
      </li>
      <li>
        تنظیمات شخصی کاربر (تم روشن/تاریک، ترجیحات اعلان و آخرین نسخه آفلاین نرخ‌ها) صرفاً در حافظه محلی دستگاه خود کاربر ذخیره می‌شود.
      </li>
      <li>
        مسیرهای مدیریتی با احراز هویت امن، محدودیت نرخ درخواست (Rate Limiting) و نشست‌های امضاشده محافظت می‌شوند.
      </li>
    </ul>
  </article>
);

export const NotFoundPage: React.FC<{onNavigate: (route: AppRoute) => void}> = ({onNavigate}) => (
  <div className="max-w-lg mx-auto py-16 text-center space-y-4 rounded-[10px] glass-panel p-8">
    <div className="text-5xl font-extrabold text-[#f89640] font-mono-num">۴۰۴</div>
    <h1 className="text-xl font-bold text-[var(--nn-cream)]">صفحه مورد نظر یافت نشد</h1>
    <p className="text-sm text-[var(--nn-mid)]">
      آدرس واردشده در وب‌اپلیکیشن نرخ‌نما وجود ندارد یا منتقل شده است.
    </p>
    <button
      type="button"
      onClick={() => onNavigate('/')}
      className="inline-flex items-center gap-2 rounded-lg bg-[#e26a18] hover:bg-[#f89640] text-[#050302] font-semibold px-5 py-2.5 text-sm transition-colors"
    >
      <ArrowRight className="w-4 h-4" />
      <span>بازگشت به صفحه اصلی</span>
    </button>
  </div>
);
