import {Download, X} from 'lucide-react';
import React, {useState} from 'react';
import {usePWAInstall} from '../hooks/usePWAInstall.ts';

export const PWAInstallButton: React.FC = () => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#f89640]/35 bg-[#f89640]/15 px-3 py-2 text-xs font-semibold text-[#c9580e] dark:text-[#ffd6aa] hover:bg-[#f89640]/25 transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
        title="نصب اپلیکیشن نرخ‌نما"
      >
        <Download className="w-4 h-4" />
        <span>نصب برنامه</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className="inline-flex items-center gap-1.5 rounded-lg glass-subtle px-3 py-2 text-xs font-medium text-[var(--nn-cream)] hover:border-[rgba(255,214,170,0.32)] transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
        >
          <Download className="w-4 h-4" />
          <span>نصب iOS</span>
        </button>

        {showGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
            <div className="w-full max-w-sm rounded-[10px] glass-modal p-6">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-bold text-[var(--nn-cream)]">
                  نصب نرخ‌نما در آیفون و آیپد
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="p-2 rounded-lg text-[var(--nn-mid)] hover:text-[var(--nn-cream)]"
                  aria-label="بستن"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="space-y-2 text-sm text-[var(--nn-mid)] list-decimal list-inside">
                <li>در مرورگر Safari دکمه اشتراک‌گذاری (Share) را لمس کنید.</li>
                <li>گزینه «Add to Home Screen» را انتخاب نمایید.</li>
                <li>دکمه «Add» را بزنید تا آیکون نرخ‌نما اضافه شود.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-5 w-full rounded-lg bg-[#e26a18] hover:bg-[#f89640] text-[#050302] py-2.5 text-sm font-semibold transition"
              >
                متوجه شدم
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
