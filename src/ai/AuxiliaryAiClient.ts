const EXPERIENTIAL_CHAT_COMPLETIONS_URL = 'https://api.experientiallabs.ai/v1/chat/completions';
const DEFAULT_AUXILIARY_MODEL = 'experiential-small-model';

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{type?: string; text?: string}> | null;
    };
  }>;
  error?: {
    message?: string;
    code?: string;
    type?: string;
  };
  provider?: string;
  model?: string;
}

function stripJsonCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  if (fenced?.[1]) {
    return fenced[1].trim();
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1).trim();
  }
  return trimmed;
}

function extractMessageText(data: ChatCompletionResponse): string {
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === 'string') {
    return content.trim();
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part?.text === 'string' ? part.text : ''))
      .join('')
      .trim();
  }
  return '';
}

export const AuxiliaryAiClient = {
  lastError: null as string | null,
  lastUsedAt: null as string | null,

  getApiKey(): string {
    return (process.env.EXPERIENTIAL_API_KEY || process.env.EXPLABS_API_KEY || '').trim();
  },

  isKeyConfigured(): boolean {
    const key = this.getApiKey();
    return Boolean(key && key !== 'MY_EXPERIENTIAL_API_KEY');
  },

  getModelName(): string {
    const fromEnv = (process.env.EXPERIENTIAL_MODEL || '').trim();
    return fromEnv || DEFAULT_AUXILIARY_MODEL;
  },

  /**
   * Detects when Gemini failed due to quota exhaustion, rate limits, daily cap,
   * missing/invalid key, or temporary unavailability so we can seamlessly route to
   * the auxiliary AI agent (`experiential-small-model`).
   */
  isGeminiLimitOrUnavailableError(err: unknown): boolean {
    if (!err) return false;
    const maybeObj = err as {status?: unknown; code?: unknown; message?: unknown};
    const status = typeof maybeObj.status === 'number' ? maybeObj.status : null;
    const code = typeof maybeObj.code === 'string' || typeof maybeObj.code === 'number'
      ? String(maybeObj.code).toUpperCase()
      : '';
    const msg = (
      err instanceof Error
        ? err.message
        : typeof maybeObj.message === 'string'
        ? maybeObj.message
        : String(err)
    ).toLowerCase();

    if (status === 429 || status === 503 || status === 502 || status === 504) {
      return true;
    }
    if (code === '429' || code === 'RESOURCE_EXHAUSTED' || code === 'UNAVAILABLE') {
      return true;
    }

    const patterns = [
      '429',
      'resource_exhausted',
      'quota',
      'rate limit',
      'rate_limit',
      'ratelimit',
      'too many requests',
      'limit exceeded',
      'exhausted',
      'daily limit',
      'overloaded',
      'service unavailable',
      '503',
      'timeout',
      'timed out',
      'aborted',
      'fetch failed',
      'econnreset',
      'api key not valid',
      'api_key_invalid',
    ];
    return patterns.some((p) => msg.includes(p));
  },

  async requestChatCompletion(options: {
    systemInstruction: string;
    userPrompt: string;
    timeoutMs?: number;
    temperature?: number;
    jsonMode?: boolean;
  }): Promise<{text: string; modelName: string}> {
    const apiKey = this.getApiKey();
    if (!apiKey || apiKey === 'MY_EXPERIENTIAL_API_KEY') {
      throw new Error('EXPERIENTIAL_API_KEY_NOT_CONFIGURED');
    }

    const modelName = this.getModelName();
    const timeoutMs = options.timeoutMs ?? 25000;

    const send = async (useJsonObjectFormat: boolean): Promise<ChatCompletionResponse> => {
      const payload: Record<string, unknown> = {
        model: modelName,
        messages: [
          {role: 'system', content: options.systemInstruction},
          {role: 'user', content: options.userPrompt},
        ],
        temperature: options.temperature ?? 0.2,
      };
      if (useJsonObjectFormat) {
        payload.response_format = {type: 'json_object'};
      }

      const res = await fetch(EXPERIENTIAL_CHAT_COMPLETIONS_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });

      const bodyText = await res.text();
      let parsedBody: ChatCompletionResponse = {};
      try {
        parsedBody = bodyText ? (JSON.parse(bodyText) as ChatCompletionResponse) : {};
      } catch {
        // Ignore JSON parse error when handling non-JSON upstream error pages
      }

      if (!res.ok) {
        const errCode = parsedBody?.error?.code || '';
        const errMsg = parsedBody?.error?.message || bodyText.slice(0, 240) || `HTTP ${res.status}`;
        const err = new Error(`EXPERIENTIAL_HTTP_${res.status}: ${errMsg}`);
        (err as {apiCode?: string; httpStatus?: number}).apiCode = errCode;
        (err as {apiCode?: string; httpStatus?: number}).httpStatus = res.status;
        throw err;
      }

      return parsedBody;
    };

    try {
      let data: ChatCompletionResponse;
      try {
        data = await send(Boolean(options.jsonMode));
      } catch (firstErr) {
        const errCode = (firstErr as {apiCode?: string})?.apiCode || '';
        const errMsg = firstErr instanceof Error ? firstErr.message.toLowerCase() : '';
        if (
          options.jsonMode &&
          (errCode === 'unsupported_capability' || errMsg.includes('response_format'))
        ) {
          data = await send(false);
        } else {
          throw firstErr;
        }
      }

      const text = extractMessageText(data);
      if (!text) {
        throw new Error('EMPTY_EXPERIENTIAL_RESPONSE');
      }

      this.lastUsedAt = new Date().toISOString();
      this.lastError = null;

      return {
        text,
        modelName: data.model?.trim() || modelName,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'EXPERIENTIAL_REQUEST_FAILED';
      this.lastError = msg;
      throw err;
    }
  },

  async generateText(options: {
    systemInstruction: string;
    userPrompt: string;
    timeoutMs?: number;
    temperature?: number;
  }): Promise<{text: string; modelName: string}> {
    return this.requestChatCompletion({
      ...options,
      jsonMode: false,
    });
  },

  async generateJson(options: {
    systemInstruction: string;
    userPrompt: string;
    timeoutMs?: number;
  }): Promise<{rawText: string; parsed: unknown; modelName: string}> {
    const result = await this.requestChatCompletion({
      systemInstruction: options.systemInstruction,
      userPrompt: options.userPrompt,
      timeoutMs: options.timeoutMs ?? 45000,
      temperature: 0.1,
      jsonMode: true,
    });

    const cleaned = stripJsonCodeFences(result.text);
    try {
      const parsed = JSON.parse(cleaned) as unknown;
      return {
        rawText: cleaned,
        parsed,
        modelName: result.modelName,
      };
    } catch {
      this.lastError = 'MALFORMED_EXPERIENTIAL_JSON';
      throw new Error('MALFORMED_EXPERIENTIAL_JSON');
    }
  },
};
