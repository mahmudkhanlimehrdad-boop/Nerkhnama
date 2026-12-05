import {GoogleGenAI} from '@google/genai';
import {SystemRepository} from '../database/SystemRepository.ts';

const ALLOWED_MODELS = [
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
  'gemini-4-neon',
  'gemini-4-argon',
  'gemini-4-carbon',
];

const DEFAULT_MODEL = 'gemini-4-hydrogen';

let cachedClient: GoogleGenAI | null = null;
let cachedApiKey: string | undefined;

export const GeminiClientManager = {
  lastError: null as string | null,
  modelVerified: false,
  verifiedModelName: '' as string,

  getApiKey(): string {
    return (process.env.GEMINI_API_KEY || '').trim();
  },

  isKeyConfigured(): boolean {
    const key = this.getApiKey();
    return Boolean(key && key !== 'MY_GEMINI_API_KEY');
  },

  getConfiguredModel(): string {
    const fromDb = SystemRepository.getSetting('gemini_model').trim();
    const fromEnv = (process.env.GEMINI_MODEL || '').trim();
    const candidate = fromDb || fromEnv || DEFAULT_MODEL;
    if (ALLOWED_MODELS.includes(candidate)) {
      return candidate;
    }
    return DEFAULT_MODEL;
  },

  getAllowedModels(): string[] {
    return [...ALLOWED_MODELS];
  },

  isEnabled(): boolean {
    return SystemRepository.getSetting('gemini_enabled') !== 'false';
  },

  getDailyLimit(): number {
    const val = Number.parseInt(SystemRepository.getSetting('gemini_daily_limit'), 10);
    return Number.isFinite(val) && val > 0 ? val : 350;
  },

  getClient(): GoogleGenAI | null {
    const key = this.getApiKey();
    if (!key || key === 'MY_GEMINI_API_KEY') {
      return null;
    }
    if (!cachedClient || cachedApiKey !== key) {
      cachedClient = new GoogleGenAI({
        apiKey: key,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
      cachedApiKey = key;
    }
    return cachedClient;
  },

  async verifyModelAvailability(): Promise<{available: boolean; model: string; error?: string}> {
    const model = this.getConfiguredModel();
    if (!this.isKeyConfigured()) {
      this.modelVerified = false;
      this.lastError = 'GEMINI_API_KEY تنظیم نشده است.';
      return {available: false, model, error: this.lastError};
    }

    const ai = this.getClient();
    if (!ai) {
      this.modelVerified = false;
      this.lastError = 'امکان مقداردهی اولیه کلاینت Gemini وجود ندارد.';
      return {available: false, model, error: this.lastError};
    }

    try {
      await ai.models.get({model});
      this.modelVerified = true;
      this.verifiedModelName = model;
      this.lastError = null;
      SystemRepository.log('gemini', 'INFO', `مدل فعال تایید شد: ${model}`);
      return {available: true, model};
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'MODEL_CHECK_FAILED';
      this.modelVerified = false;
      this.lastError = msg;
      SystemRepository.log('gemini', 'WARN', `بررسی مدل ${model} ناموفق بود: ${msg}`);
      return {available: false, model, error: msg};
    }
  },
};
