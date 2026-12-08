import React, {useEffect, useRef} from 'react';

const EZRATE_SCRIPT_SRC = 'https://ezrate.me/widget.js';
const MARQUEE_DURATION = '280s';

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
    const applySlowMarquee = () => {
      const host = hostRef.current;
      if (!host) return;
      const tracks = host.querySelectorAll<HTMLElement>('.ezw-mqt');
      tracks.forEach((track) => {
        track.style.setProperty('animation-duration', MARQUEE_DURATION, 'important');
      });
    };

    applySlowMarquee();
    let observer: MutationObserver | null = null;
    if (hostRef.current && typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => {
        applySlowMarquee();
      });
      observer.observe(hostRef.current, {childList: true, subtree: true});
    }

    const triggerScan = () => {
      if (window.EZRateWidgets?.scan) {
        window.EZRateWidgets.scan();
      }
      applySlowMarquee();
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${EZRATE_SCRIPT_SRC}"]`
    );

    if (existingScript) {
      triggerScan();
      existingScript.addEventListener('load', triggerScan);
      return () => {
        observer?.disconnect();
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
