import {ChevronDown} from 'lucide-react';
import React, {useState} from 'react';

interface FaqItem {
  id: string;
  question: string;
  answer: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'assets',
    question: 'نرخ‌نما کدام قیمت‌های بازار طلا را نمایش می‌دهد؟',
    answer:
      'نرخ‌نما قیمت مرجع و (در صورت ارائه توسط منبع) قیمت خرید و فروش واقعی طلای ۱۸ عیار، مظنه آب‌شده (یک مثقال عیار ۱۷) و انس جهانی طلا (XAU/USD) را پس از اعتبارسنجی فنی و تطبیق واحد نمایش می‌دهد.',
  },
  {
    id: 'transparency',
    question: 'چرا ممکن است برای برخی نرخ‌ها عبارت «اطلاعات موجود نیست» نمایش داده شود؟',
    answer:
      'اصل بنیادین نرخ‌نما شفافیت مطلق است و هیچ نرخ خرید یا فروش فرضی با افزودن درصد ساخته نمی‌شود. تنها زمانی قیمت خرید و فروش جداگانه نمایش داده می‌شود که منبع داده هر دو مقدار مستقل و معتبر را ارائه کرده باشد.',
  },
  {
    id: 'validation',
    question: 'داده‌های دریافتی چگونه پیش از نمایش اعتبارسنجی می‌شوند؟',
    answer:
      'تمام نرخ‌ها پیش از نمایش از نظر واحد پول (تومان، ریال و دلار)، زمان بروزرسانی به وقت تهران، نوسانات ناگهانی یا خطای ده برابری ریال و تومان و هم‌خوانی با سوابق تاییدشده بررسی می‌شوند.',
  },
  {
    id: 'pwa',
    question: 'آیا نرخ‌نما روی موبایل و در زمان قطعی اینترنت هم کار می‌کند؟',
    answer:
      'بله. نرخ‌نما به عنوان یک وب‌اپلیکیشن پیشرونده (PWA) روی اندروید، iOS و دسکتاپ قابل نصب است و در صورت قطعی اینترنت، آخرین داده‌های معتبر ذخیره‌شده را با اعلام وضعیت آفلاین به شما نشان می‌دهد.',
  },
];

export const FaqSection: React.FC = () => {
  const [openId, setOpenId] = useState<string | null>(FAQ_ITEMS[0].id);

  return (
    <section aria-labelledby="faq-heading" className="py-4 flex flex-col items-center">
      <h2
        id="faq-heading"
        className="text-2xl sm:text-3xl font-semibold tracking-tight text-center text-[var(--nn-cream)] text-balance"
      >
        پرسش‌های متداول
      </h2>

      <div className="w-full max-w-[720px] mt-6 px-5 sm:px-6 py-1 rounded-[10px] glass-panel">
        {FAQ_ITEMS.map((item) => {
          const isOpen = openId === item.id;
          return (
            <div
              key={item.id}
              className="solace-q"
              data-open={isOpen ? 'true' : undefined}
            >
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setOpenId(isOpen ? null : item.id)}
                className="w-full flex items-center justify-between gap-5 py-4 text-right text-[15px] sm:text-base font-medium text-[var(--nn-cream)] hover:text-[#ffd6aa] dark:hover:text-[#ffd6aa] transition-colors focus-visible:outline-2 focus-visible:outline-[var(--nn-cream)] focus-visible:outline-offset-2"
              >
                <span>{item.question}</span>
                <ChevronDown className="solace-chevron w-4 h-4 shrink-0 text-[var(--nn-mid)]" />
              </button>
              <div className="solace-a">
                <div>
                  <p className="pb-4 pl-6 text-sm leading-7 text-[var(--nn-mid)]">
                    {item.answer}
                  </p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
};
