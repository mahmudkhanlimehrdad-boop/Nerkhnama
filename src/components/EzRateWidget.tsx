import React, {useEffect, useRef} from 'react';

const EZRATE_SCRIPT_SRC = 'https://ezrate.me/widget.js';

declare global {
  interface Window {
    EZRateWidgets?: {
      scan: () => void;
    };
  }
}

interface EzRateWidgetProps {
  widgetId: string;
  className?: string;
}

export const EzRateWidget: React.FC<EzRateWidgetProps> = ({widgetId, className = ''}) => {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const applyWidgetAdjustments = () => {
      const targetTheme = document.documentElement.classList.contains('dark') ? 'dark' : 'light';
      host.querySelectorAll<HTMLElement>('.ezw').forEach((ezw) => {
        if (ezw.getAttribute('data-theme') !== targetTheme) {
          ezw.setAttribute('data-theme', targetTheme);
        }
      });

      // Guarantee no marquee motion even if an animated track ever renders
      host.querySelectorAll<HTMLElement>('.ezw-mqt').forEach((track) => {
        track.style.setProperty('animation', 'none', 'important');
        track.style.setProperty('transform', 'none', 'important');
        if (typeof track.getAnimations === 'function') {
          try {
            track.getAnimations().forEach((anim) => anim.cancel());
          } catch {
            // Ignore cancel errors on detached nodes
          }
        }
      });
    };

    applyWidgetAdjustments();

    let observer: MutationObserver | null = null;
    let themeObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => {
        applyWidgetAdjustments();
      });
      observer.observe(host, {childList: true, subtree: true});

      themeObserver = new MutationObserver(() => {
        applyWidgetAdjustments();
      });
      themeObserver.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ['class'],
      });
    }

    const triggerScan = () => {
      if (window.EZRateWidgets?.scan) {
        window.EZRateWidgets.scan();
      }
      applyWidgetAdjustments();
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${EZRATE_SCRIPT_SRC}"]`
    );

    if (existingScript) {
      triggerScan();
      existingScript.addEventListener('load', triggerScan);
      return () => {
        observer?.disconnect();
        themeObserver?.disconnect();
        existingScript.removeEventListener('load', triggerScan);
      };
    }

    const script = document.createElement('script');
    script.src = EZRATE_SCRIPT_SRC;
    script.async = true;
    script.addEventListener('load', triggerScan);
    document.body.appendChild(script);

    return () => {
      observer?.disconnect();
      themeObserver?.disconnect();
      script.removeEventListener('load', triggerScan);
    };
  }, [widgetId]);

  return (
    <div className={`rounded-[10px] glass-panel p-2.5 sm:p-3 overflow-hidden ${className}`}>
      <div dir="rtl" ref={hostRef}>
        <div
          key={widgetId}
          className="ezrate-widget"
          data-ezrate={widgetId}
          data-lang="fa"
          data-currency="irt"
        >
          <a href="https://ezrate.me/fa" title="قیمت ارز">
            قیمت ارز — EZRate
          </a>
        </div>
      </div>
    </div>
  );
};
