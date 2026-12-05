import {PriceRepository} from '../database/PriceRepository.ts';
import type {RawProviderQuote, ValidationStatus} from '../types/market.ts';

export interface ValidationOutcome {
  status: ValidationStatus;
  isStale: boolean;
  notes: string[];
}

const MESGHAL_17K_TO_18K_GRAM_FACTOR = 4.331802; // 4.6083 * (705 / 750)

export const ValidationService = {
  validateBatch(quotes: RawProviderQuote[]): Map<RawProviderQuote, ValidationOutcome> {
    const outcomes = new Map<RawProviderQuote, ValidationOutcome>();
    const nowMs = Date.now();

    const quote18k = quotes.find((q) => q.assetType === 'gold_18k');
    const quoteMesghal = quotes.find((q) => q.assetType === 'gold_mesghal');

    for (const quote of quotes) {
      const notes: string[] = [];
      let status: ValidationStatus = 'APPROVED';
      let isStale = quote.isStaleFromSource;

      // 1. Numeric & positive check
      if (
        quote.referencePrice === null ||
        typeof quote.referencePrice !== 'number' ||
        !Number.isFinite(quote.referencePrice) ||
        quote.referencePrice <= 0
      ) {
        status = 'REJECTED';
        notes.push('قیمت مرجع نامعتبر یا غیرمثبت است.');
      }

      // 2. Unit & currency verification (prevent Toman/Rial confusion)
      if (!quote.currency || !quote.unit) {
        status = 'REJECTED';
        notes.push('واحد پول یا واحد قیمت مشخص نیست.');
      } else if (quote.assetType === 'xau' && quote.currency !== 'USD') {
        status = 'REJECTED';
        notes.push(`واحد غیرمنتظره برای انس جهانی: ${quote.currency}`);
      } else if (
        (quote.assetType === 'gold_18k' || quote.assetType === 'gold_mesghal') &&
        quote.currency === 'IRR'
      ) {
        if (status !== 'REJECTED') status = 'REVIEW';
        notes.push('واحد منبع به ریال (IRR) گزارش شده و نیازمند بررسی تطبیق با تومان است.');
      } else if (
        (quote.assetType === 'gold_18k' || quote.assetType === 'gold_mesghal') &&
        quote.currency !== 'IRT'
      ) {
        status = 'REJECTED';
        notes.push(`واحد نامعتبر برای طلای داخلی: ${quote.currency}`);
      }

      // 3. Independent buy/sell check
      if (quote.buyPrice !== null || quote.sellPrice !== null) {
        if (quote.buyPrice === null || quote.sellPrice === null) {
          if (status !== 'REJECTED') status = 'REVIEW';
          notes.push('فقط یکی از قیمت‌های خرید یا فروش ارسال شده است.');
        } else {
          if (!Number.isFinite(quote.buyPrice) || quote.buyPrice <= 0) {
            status = 'REJECTED';
            notes.push('قیمت خرید نامعتبر است.');
          }
          if (!Number.isFinite(quote.sellPrice) || quote.sellPrice <= 0) {
            status = 'REJECTED';
            notes.push('قیمت فروش نامعتبر است.');
          }
          if (quote.buyPrice > quote.sellPrice) {
            if (status !== 'REJECTED') status = 'REVIEW';
            notes.push('قیمت خرید از قیمت فروش بیشتر است؛ نیازمند بررسی.');
          }
        }
      }

      // 4. Timestamp validity & staleness (>10 minutes)
      if (!quote.sourceTimestamp) {
        status = 'REJECTED';
        notes.push('زمان ثبت داده در منبع نامعتبر یا خالی است.');
      } else {
        const tsMs = Date.parse(quote.sourceTimestamp);
        if (Number.isNaN(tsMs)) {
          status = 'REJECTED';
          notes.push('فرمت زمان ثبت منبع نامعتبر است.');
        } else {
          const diffMs = nowMs - tsMs;
          if (diffMs < -5 * 60 * 1000) {
            if (status !== 'REJECTED') status = 'REVIEW';
            notes.push('زمان ثبت منبع جلوتر از ساعت فعلی است.');
          }
          if (diffMs > 10 * 60 * 1000) {
            isStale = true;
            notes.push('داده بیش از ۱۰ دقیقه قدیمی است.');
          }
        }
      }

      // 5. Historical sudden change & possible Toman/Rial 10x anomaly check
      if (status !== 'REJECTED' && quote.referencePrice !== null) {
        const prev = PriceRepository.getLatestApprovedByAsset(quote.assetType);
        if (prev && prev.reference_price > 0) {
          const ratio = quote.referencePrice / prev.reference_price;
          if (ratio >= 8.5 && ratio <= 11.5) {
            status = 'REVIEW';
            notes.push('احتمال تغییر ناگهانی ۱۰ برابری (اختلاف ریال و تومان) وجود دارد.');
          } else if (Math.abs(ratio - 1) > 0.15) {
            status = 'REVIEW';
            notes.push(
              `تغییر شدید (${((ratio - 1) * 100).toFixed(2)}٪) نسبت به آخرین رکورد معتبر.`
            );
          }
        }
      }

      // 6. Cross-check 18K gold vs 17K Mesghal parity
      if (
        status !== 'REJECTED' &&
        quote18k?.referencePrice &&
        quoteMesghal?.referencePrice &&
        (quote.assetType === 'gold_18k' || quote.assetType === 'gold_mesghal') &&
        quote18k.currency === quoteMesghal.currency
      ) {
        const implied18kFromMesghal = quoteMesghal.referencePrice / MESGHAL_17K_TO_18K_GRAM_FACTOR;
        const parityDiff =
          Math.abs(implied18kFromMesghal - quote18k.referencePrice) / quote18k.referencePrice;
        if (parityDiff > 0.04) {
          status = 'REVIEW';
          notes.push(
            `اختلاف ${(parityDiff * 100).toFixed(2)}٪ بین نسبت وزنی/عیاری مظنه مثقال ۱۷ و گرم ۱۸ عیار.`
          );
        }
      }

      // 7. Sanity range check (avoid obviously broken 1-digit or negative values)
      if (status !== 'REJECTED' && quote.referencePrice !== null) {
        if (quote.assetType === 'xau' && (quote.referencePrice < 100 || quote.referencePrice > 50000)) {
          status = 'REVIEW';
          notes.push('مقدار انس جهانی خارج از بازه متعارف تاریخی است.');
        }
      }

      outcomes.set(quote, {status, isStale, notes});
    }

    return outcomes;
  },
};
