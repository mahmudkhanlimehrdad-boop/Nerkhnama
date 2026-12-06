import {ThinkingLevel} from '@google/genai';
import {AuxiliaryAiClient} from '../ai/AuxiliaryAiClient.ts';
import {GeminiClientManager} from '../ai/GeminiClient.ts';
import {ASSISTANT_SYSTEM_INSTRUCTION} from '../ai/GeminiPrompt.ts';
import {InspectionRepository} from '../database/InspectionRepository.ts';
import {PriceRepository} from '../database/PriceRepository.ts';
import {SystemRepository} from '../database/SystemRepository.ts';
import type {AssetType} from '../types/market.ts';
import {PriceService} from './PriceService.ts';

function formatTehranTime(iso: string | null | undefined): string {
  if (!iso) return 'نامشخص';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'نامشخص';
  return new Intl.DateTimeFormat('fa-IR', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}

function summarize24hForAsset(assetType: AssetType) {
  const now = new Date();
  const from = new Date(now.getTime() - 24 * 3600 * 1000).toISOString();
  const records = PriceRepository.getApprovedHistory(assetType, from, now.toISOString());
  if (records.length === 0) {
    return {count: 0, min: null, max: null, first: null, last: null, changePct: null};
  }
  const prices = records.map((r) => r.reference_price);
  const first = records[0];
  const last = records[records.length - 1];
  const changePct =
    records.length >= 2 && first.reference_price > 0
      ? Number(
          (((last.reference_price - first.reference_price) / first.reference_price) * 100).toFixed(2)
        )
      : last.change_pct;

  return {
    count: records.length,
    min: Math.min(...prices),
    max: Math.max(...prices),
    firstPrice: first.reference_price,
    lastPrice: last.reference_price,
    firstTimeTehran: formatTehranTime(first.source_timestamp),
    lastTimeTehran: formatTehranTime(last.source_timestamp),
    changePct,
  };
}

export const AssistantService = {
  async ask(question: string): Promise<{
    answer: string;
    modelName: string;
    provider?: 'gemini' | 'experiential';
    fallbackUsed?: boolean;
    groundedAt: string;
    error?: string;
  }> {
    const trimmed = question.trim();
    if (!trimmed || trimmed.length > 600) {
      return {
        answer: 'لطفاً پرسش خود را در حداکثر ۶۰۰ کاراکتر وارد کنید.',
        modelName: GeminiClientManager.getConfiguredModel(),
        groundedAt: new Date().toISOString(),
      };
    }

    if (!GeminiClientManager.isEnabled()) {
      return {
        answer: 'دستیار هوشمند در حال حاضر در تنظیمات سیستم غیرفعال شده است.',
        modelName: GeminiClientManager.getConfiguredModel(),
        groundedAt: new Date().toISOString(),
        error: 'GEMINI_DISABLED',
      };
    }

    const ai = GeminiClientManager.getClient();
    const auxiliaryReady = AuxiliaryAiClient.isKeyConfigured();
    if (!ai && !auxiliaryReady) {
      return {
        answer: 'سرویس هوش مصنوعی در حال حاضر متصل نیست (کلید API تنظیم نشده است).',
        modelName: GeminiClientManager.getConfiguredModel(),
        groundedAt: new Date().toISOString(),
        error: 'GEMINI_NOT_CONFIGURED',
      };
    }

    const snapshot = PriceService.getLatestApprovedPublicPrices();
    const latestInspection = InspectionRepository.getLatest();
    const counts = PriceRepository.getCountsByValidationStatus();

    const dbContext = {
      currentTimeTehran: formatTehranTime(new Date().toISOString()),
      lastSuccessfulFetchTehran: formatTehranTime(snapshot.lastSuccessfulFetch),
      staleWarning: snapshot.staleWarning,
      serviceAvailable: snapshot.serviceAvailable,
      latestApprovedPrices: {
        gold_18k: snapshot.assets.gold_18k
          ? {
              title: snapshot.assets.gold_18k.titleFa,
              referencePrice: snapshot.assets.gold_18k.referencePrice,
              buyPrice: snapshot.assets.gold_18k.buyPrice,
              sellPrice: snapshot.assets.gold_18k.sellPrice,
              hasIndependentBuySell: snapshot.assets.gold_18k.hasIndependentBuySell,
              unit: snapshot.assets.gold_18k.unitFa,
              changePct: snapshot.assets.gold_18k.changePct,
              sourceTimeTehran: formatTehranTime(snapshot.assets.gold_18k.sourceTimestamp),
              validationStatus: snapshot.assets.gold_18k.validationStatus,
              inspectionStatus: snapshot.assets.gold_18k.inspectionStatus,
              isStale: snapshot.assets.gold_18k.isStale,
            }
          : null,
        gold_mesghal: snapshot.assets.gold_mesghal
          ? {
              title: snapshot.assets.gold_mesghal.titleFa,
              referencePrice: snapshot.assets.gold_mesghal.referencePrice,
              buyPrice: snapshot.assets.gold_mesghal.buyPrice,
              sellPrice: snapshot.assets.gold_mesghal.sellPrice,
              hasIndependentBuySell: snapshot.assets.gold_mesghal.hasIndependentBuySell,
              unit: snapshot.assets.gold_mesghal.unitFa,
              changePct: snapshot.assets.gold_mesghal.changePct,
              sourceTimeTehran: formatTehranTime(snapshot.assets.gold_mesghal.sourceTimestamp),
              validationStatus: snapshot.assets.gold_mesghal.validationStatus,
              inspectionStatus: snapshot.assets.gold_mesghal.inspectionStatus,
              isStale: snapshot.assets.gold_mesghal.isStale,
            }
          : null,
        xau: snapshot.assets.xau
          ? {
              title: snapshot.assets.xau.titleFa,
              referencePrice: snapshot.assets.xau.referencePrice,
              unit: snapshot.assets.xau.unitFa,
              changePct: snapshot.assets.xau.changePct,
              sourceTimeTehran: formatTehranTime(snapshot.assets.xau.sourceTimestamp),
              validationStatus: snapshot.assets.xau.validationStatus,
              inspectionStatus: snapshot.assets.xau.inspectionStatus,
              isStale: snapshot.assets.xau.isStale,
            }
          : null,
      },
      last24hDatabaseStats: {
        gold_18k: summarize24hForAsset('gold_18k'),
        gold_mesghal: summarize24hForAsset('gold_mesghal'),
        xau: summarize24hForAsset('xau'),
      },
      validationCounts: counts,
      latestInspection: latestInspection
        ? {
            overall_status: latestInspection.overall_status,
            confidence: latestInspection.confidence,
            summary: latestInspection.summary,
            checkedAtTehran: formatTehranTime(latestInspection.checked_at),
            anomalies: latestInspection.anomalies,
          }
        : null,
    };

    const userPrompt = `داده‌های واقعی ثبت‌شده در سیستم نرخ‌نما:\n${JSON.stringify(dbContext, null, 2)}\n\nپرسش کاربر:\n${trimmed}`;
    const geminiModelName = GeminiClientManager.getConfiguredModel();

    const askWithAuxiliary = async (reason: string) => {
      SystemRepository.log(
        'auxiliary_ai',
        'WARN',
        `ارجاع دستیار هوشمند به ایجینت کمکی (${AuxiliaryAiClient.getModelName()}) به دلیل: ${reason}`
      );
      const auxRes = await AuxiliaryAiClient.generateText({
        systemInstruction: ASSISTANT_SYSTEM_INSTRUCTION,
        userPrompt,
        timeoutMs: 25000,
        temperature: 0.2,
      });
      return {
        answer: auxRes.text,
        modelName: auxRes.modelName,
        provider: 'experiential' as const,
        fallbackUsed: true,
        groundedAt: new Date().toISOString(),
      };
    };

    if (!ai) {
      try {
        return await askWithAuxiliary('تنظیم نشدن کلید Gemini');
      } catch (auxErr) {
        const msg = auxErr instanceof Error ? auxErr.message : 'ASSISTANT_ERROR';
        SystemRepository.log('assistant', 'ERROR', `خطا در ایجینت کمکی دستیار: ${msg}`);
        return {
          answer: 'در حال حاضر امکان پاسخ‌گویی توسط دستیار هوشمند وجود ندارد. لطفاً کمی بعد دوباره تلاش کنید.',
          modelName: AuxiliaryAiClient.getModelName(),
          groundedAt: new Date().toISOString(),
          error: msg,
        };
      }
    }

    try {
      const response = await ai.models.generateContent({
        model: geminiModelName,
        contents: userPrompt,
        config: {
          abortSignal: AbortSignal.timeout(25000),
          systemInstruction: ASSISTANT_SYSTEM_INSTRUCTION,
          thinkingConfig: {thinkingLevel: ThinkingLevel.LOW},
        },
      });

      const answer = (response.text ?? '').trim();
      if (!answer) {
        if (auxiliaryReady) {
          return await askWithAuxiliary('پاسخ خالی از Gemini');
        }
        return {
          answer: 'پاسخی از سرویس هوش مصنوعی دریافت نشد.',
          modelName: geminiModelName,
          groundedAt: new Date().toISOString(),
          error: 'EMPTY_RESPONSE',
        };
      }

      return {
        answer,
        modelName: geminiModelName,
        provider: 'gemini',
        fallbackUsed: false,
        groundedAt: new Date().toISOString(),
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ASSISTANT_ERROR';
      GeminiClientManager.lastError = msg;
      SystemRepository.log('assistant', 'WARN', `خطا در دستیار Gemini: ${msg}`);

      if (auxiliaryReady && AuxiliaryAiClient.isGeminiLimitOrUnavailableError(err)) {
        try {
          return await askWithAuxiliary(msg);
        } catch (auxErr) {
          const auxMsg = auxErr instanceof Error ? auxErr.message : 'AUXILIARY_ASSISTANT_ERROR';
          SystemRepository.log('assistant', 'ERROR', `خطا در ایجینت کمکی دستیار: ${auxMsg}`);
          return {
            answer: 'در حال حاضر امکان پاسخ‌گویی توسط دستیار هوشمند وجود ندارد. لطفاً کمی بعد دوباره تلاش کنید.',
            modelName: AuxiliaryAiClient.getModelName(),
            groundedAt: new Date().toISOString(),
            error: auxMsg,
          };
        }
      }

      return {
        answer: 'در حال حاضر امکان پاسخ‌گویی توسط دستیار هوشمند وجود ندارد. لطفاً کمی بعد دوباره تلاش کنید.',
        modelName: geminiModelName,
        groundedAt: new Date().toISOString(),
        error: msg,
      };
    }
  },
};
