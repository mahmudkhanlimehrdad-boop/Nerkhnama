import React, {useEffect, useRef} from 'react';

interface HalftoneDotsBackgroundProps {
  theme: 'dark' | 'light';
}

const hash = (i: number, j: number): number => {
  const h = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
  return h - Math.floor(h);
};

const mix = (
  a: readonly [number, number, number],
  b: readonly [number, number, number],
  t: number
): [number, number, number] => [
  Math.round(a[0] + (b[0] - a[0]) * t),
  Math.round(a[1] + (b[1] - a[1]) * t),
  Math.round(a[2] + (b[2] - a[2]) * t),
];

export const HalftoneDotsBackground: React.FC<HalftoneDotsBackgroundProps> = ({theme}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const themeRef = useRef(theme);
  themeRef.current = theme;

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let W = 0;
    let H = 0;
    let dpr = 1;
    let step = 0;
    let cols = 0;
    let rows = 0;
    let seed: Array<[number, number, number]> = [];
    let mx = -9999;
    let my = -9999;
    let tmx = -9999;
    let tmy = -9999;
    let rafId = 0;

    const size = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      W = cv.clientWidth;
      H = cv.clientHeight;
      cv.width = W * dpr;
      cv.height = H * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      step = Math.max(14, Math.min(W / 1600, H / 940) * 20.5);
      cols = Math.ceil(W / step) + 1;
      rows = Math.ceil(H / step) + 1;
      seed = [];
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) {
          seed.push([hash(i, j), hash(i + 71, j + 13), hash(i + 9, j + 97)]);
        }
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      const r = cv.getBoundingClientRect();
      tmx = e.clientX - r.left;
      tmy = e.clientY - r.top;
    };

    const onPointerLeave = () => {
      tmx = -9999;
      tmy = -9999;
    };

    window.addEventListener('resize', size);
    window.addEventListener('pointermove', onPointerMove, {passive: true});
    document.addEventListener('pointerleave', onPointerLeave);
    size();

    // Solace dark palette: deep amber-orange at top -> luminous amber -> pale peach
    const DARK_C0 = [226, 106, 24] as const;
    const DARK_C1 = [248, 150, 64] as const;
    const DARK_C2 = [255, 214, 170] as const;

    // Warm light-mode counterpart for crisp legibility on ivory canvas
    const LIGHT_C0 = [212, 102, 26] as const;
    const LIGHT_C1 = [232, 150, 74] as const;
    const LIGHT_C2 = [242, 198, 148] as const;

    const draw = (t: number) => {
      ctx.clearRect(0, 0, W, H);
      mx += (tmx - mx) * 0.12;
      my += (tmy - my) * 0.12;

      const isDark = themeRef.current === 'dark';
      ctx.globalAlpha = isDark ? 1 : 0.28;

      const C0 = isDark ? DARK_C0 : LIGHT_C0;
      const C1 = isDark ? DARK_C1 : LIGHT_C1;
      const C2 = isDark ? DARK_C2 : LIGHT_C2;

      const top = H * 0.1;
      const full = H * 0.36;
      const R = step * 0.37;

      for (let j = 0; j < rows; j++) {
        const y = j * step + step * 0.5;
        if (y < top - step * 2) continue;
        const v = Math.min(1, Math.max(0, (y - top) / (full - top)));
        const col =
          v < 0.55
            ? mix(C0, C1, v / 0.55)
            : mix(C1, C2, ((v - 0.55) / 0.45) * 0.85 + Math.max(0, (y - H * 0.9) / (H * 0.1)) * 0.15);
        ctx.fillStyle = `rgb(${col[0]},${col[1]},${col[2]})`;

        for (let i = 0; i < cols; i++) {
          const x = i * step + step * 0.5;
          const [a, b, c] = seed[j * cols + i];
          const wave = calm
            ? 0.7
            : 0.5 +
              0.5 *
                Math.sin(t * (1.6 + b * 2.6) + a * 6.283 + Math.sin(t * 0.7 + i * 0.21 + j * 0.13) * 1.4);
          const keep = Math.min(1, v * 1.6 + 0.12) - a * 0.6;
          if (keep <= 0 && c > 0.08) continue;
          let s = (0.42 + 0.58 * Math.pow(wave, 1.3)) * Math.min(1, 0.5 + v * 0.6) * (keep > 0 ? 1 : 0.8);
          const dx = x - mx;
          const dy = y - my;
          const d2 = dx * dx + dy * dy;
          const hov = Math.exp(-d2 / (step * step * 22));
          s = Math.min(1.05, s + hov * 0.7);
          const r = R * s;
          if (r < 0.6) continue;
          ctx.beginPath();
          ctx.arc(x, y, r, 0, 6.2832);
          ctx.fill();
        }
      }
    };

    const loop = (ms: number) => {
      draw(ms / 1000);
      rafId = window.requestAnimationFrame(loop);
    };
    rafId = window.requestAnimationFrame(loop);

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', size);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
    };
  }, []);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 w-full h-full pointer-events-none z-0"
    />
  );
};
