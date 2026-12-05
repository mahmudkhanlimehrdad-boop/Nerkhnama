import {Bot, Send, Sparkles} from 'lucide-react';
import React, {useState} from 'react';
import {formatTehranDateTime} from '../utils/formatters.ts';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestampIso: string;
}

const SUGGESTIONS = [
  'آخرین قیمت طلای ۱۸ عیار چقدر است؟',
  'قیمت مظنه امروز چقدر تغییر کرده؟',
  'آخرین قیمت انس جهانی چیست؟',
  'آخرین اطلاعات چه زمانی دریافت شده؟',
  'وضعیت اعتبار قیمت‌ها چگونه است؟',
  'در ۲۴ ساعت گذشته چه تغییری ثبت شده است؟',
];

export const AssistantPage: React.FC = () => {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      text: 'سلام! من «دستیار نرخ‌نما» هستم. تمام پاسخ‌های من فقط بر اساس قیمت‌ها و گزارش‌های واقعی ثبت‌شده در سیستم ارائه می‌شود. درباره قیمت طلای ۱۸ عیار، مظنه آب‌شده، انس جهانی یا وضعیت اعتبار داده‌ها بپرسید.',
      timestampIso: new Date().toISOString(),
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);

  const sendQuestion = async (questionText: string) => {
    const trimmed = questionText.trim();
    if (!trimmed || loading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: trimmed,
      timestampIso: new Date().toISOString(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const res = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({question: trimmed}),
      });
      const json = (await res.json()) as {
        answer?: string;
        groundedAt?: string;
        error?: string;
      };

      const replyText =
        json.answer || json.error || 'پاسخی از سرویس دستیار دریافت نشد.';

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: replyText,
          timestampIso: json.groundedAt || new Date().toISOString(),
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: 'در ارتباط با سرور نرخ‌نما خطا رخ داد. لطفاً اتصال اینترنت خود را بررسی کنید.',
          timestampIso: new Date().toISOString(),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-extrabold text-[var(--nn-cream)] flex items-center gap-2.5">
          <Bot className="w-6 h-6 text-[#f89640]" />
          <span>دستیار نرخ‌نما</span>
        </h1>
        <p className="text-sm text-[var(--nn-mid)] mt-1">
          پاسخ‌گویی فارسی متکی بر پایگاه داده واقعی سیستم (بدون قیمت‌سازی یا حدس بازار)
        </p>
      </div>

      {/* Suggested Questions */}
      <div className="flex flex-wrap gap-2">
        {SUGGESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={loading}
            onClick={() => void sendQuestion(q)}
            className="rounded-lg glass-subtle px-3 py-2 text-xs text-[var(--nn-soft)] hover:border-[#f89640]/45 hover:text-[var(--nn-cream)] transition-colors min-h-[38px]"
          >
            {q}
          </button>
        ))}
      </div>

      {/* Chat Container */}
      <div className="rounded-[10px] glass-panel flex flex-col h-[520px]">
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${msg.role === 'user' ? 'justify-start' : 'justify-end'}`}
            >
              <div
                className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-7 ${
                  msg.role === 'user'
                    ? 'bg-[#e26a18] text-[#050302] dark:bg-[#f89640] dark:text-[#050302] font-medium'
                    : 'glass-subtle text-[var(--nn-cream)]'
                }`}
              >
                <div className="whitespace-pre-wrap">{msg.text}</div>
                <div
                  className={`text-[10px] mt-1.5 font-mono-num ${
                    msg.role === 'user'
                      ? 'text-[#050302]/75'
                      : 'text-[var(--nn-mid)]'
                  }`}
                >
                  {formatTehranDateTime(msg.timestampIso)}
                </div>
              </div>
            </div>
          ))}

          {loading && (
            <div className="flex justify-end">
              <div className="rounded-xl glass-subtle px-4 py-3 text-xs text-[var(--nn-mid)] flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#f89640] animate-pulse" />
                <span>در حال بررسی داده‌های واقعی سیستم...</span>
              </div>
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendQuestion(input);
          }}
          className="border-t border-[var(--nn-line)] p-3 flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="سوال خود را درباره قیمت‌ها و وضعیت داده‌ها بنویسید..."
            className="flex-1 rounded-lg glass-input px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#f89640]"
            maxLength={600}
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#e26a18] hover:bg-[#f89640] text-[#050302] font-semibold px-4 py-2.5 text-sm transition-colors disabled:opacity-50 min-h-[44px]"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">ارسال</span>
          </button>
        </form>
      </div>
    </div>
  );
};
