import { useEffect, useRef } from 'react';
import { LAND_ROWS, LAND_STEP, LAND_TOP } from '@/lib/landmask';

export interface MapPoint {
  lat: number;
  lon: number;
}

export type MapStatus = 'off' | 'starting' | 'on';

const ROWS = LAND_ROWS.length;
const COLS = LAND_ROWS[0]?.length ?? 0;

/** Every land cell as a [lon, lat] dot centre, computed once. */
const DOTS: [number, number][] = [];
for (let r = 0; r < ROWS; r++) {
  const row = LAND_ROWS[r];
  for (let c = 0; c < COLS; c++) {
    if (row[c] === '1') DOTS.push([-180 + (c + 0.5) * LAND_STEP, LAND_TOP - (r + 0.5) * LAND_STEP]);
  }
}

const RGB: Record<MapStatus, string> = {
  off: '217,138,134',
  starting: '207,205,196',
  on: '143,227,200',
};

/**
 * Full-bleed dot-matrix world. The camera keeps the current exit near the top
 * third, the pulse and the trail use the state colour, and the whole thing is
 * redrawn on a canvas so it stays smooth on a phone.
 */
export function DotMap({ current, trail, status }: { current: MapPoint | null; trail: MapPoint[]; status: MapStatus }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ current, trail, status });
  live.current = { current, trail, status };

  useEffect(() => {
    const cv = canvas.current;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let w = 0;
    let h = 0;
    let camLo: number | null = null;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);

    const size = () => {
      w = cv.clientWidth;
      h = cv.clientHeight;
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    };

    const draw = (time: number) => {
      const { current: cur, trail: tr, status: st } = live.current;
      if (cv.clientWidth !== w || cv.clientHeight !== h) size();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const anchor = cur ?? tr[tr.length - 1] ?? { lat: 30, lon: 10 };
      const k = Math.max(h / 125, w / 90);
      const cLa = Math.max(8, Math.min(40, anchor.lat));
      if (camLo === null) camLo = anchor.lon;
      camLo += (anchor.lon - camLo) * 0.07;

      const X = (lo: number) => w / 2 + (lo - camLo!) * k;
      const Y = (la: number) => h * 0.34 - (la - cLa) * k;

      const r = Math.max(1, k * LAND_STEP * 0.26);
      ctx.fillStyle = 'rgba(236,235,230,.34)';
      for (let i = 0; i < DOTS.length; i++) {
        const x = X(DOTS[i][0]);
        if (x < -4 || x > w + 4) continue;
        ctx.beginPath();
        ctx.arc(x, Y(DOTS[i][1]), r, 0, 6.2832);
        ctx.fill();
      }

      const c = RGB[st];
      if (st === 'on' && tr.length) {
        ctx.strokeStyle = `rgba(${c},.95)`;
        ctx.lineWidth = 2.4;
        ctx.lineCap = 'round';
        ctx.setLineDash([0.1, 7]);
        ctx.beginPath();
        tr.forEach((p, i) => (i ? ctx.lineTo(X(p.lon), Y(p.lat)) : ctx.moveTo(X(p.lon), Y(p.lat))));
        if (cur) ctx.lineTo(X(cur.lon), Y(cur.lat));
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.lineCap = 'butt';
        ctx.fillStyle = `rgba(${c},1)`;
        for (const p of tr) {
          ctx.beginPath();
          ctx.arc(X(p.lon), Y(p.lat), 3.2, 0, 6.2832);
          ctx.fill();
        }
      }

      if (cur) {
        const x0 = X(cur.lon);
        const y0 = Y(cur.lat);
        const ph = (time / 1900) % 1;

        ctx.strokeStyle = `rgba(${c},${0.5 * (1 - ph)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x0, y0, 6 + ph * 34, 0, 6.2832);
        ctx.stroke();

        const gr = ctx.createRadialGradient(x0, y0, 0, x0, y0, 26);
        gr.addColorStop(0, `rgba(${c},.5)`);
        gr.addColorStop(1, `rgba(${c},0)`);
        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.arc(x0, y0, 26, 0, 6.2832);
        ctx.fill();

        ctx.fillStyle = `rgb(${c})`;
        ctx.beginPath();
        ctx.arc(x0, y0, 3.5, 0, 6.2832);
        ctx.fill();
      }

      raf = requestAnimationFrame(draw);
    };

    size();
    raf = requestAnimationFrame(draw);

    const ro = new ResizeObserver(() => size());
    ro.observe(cv);
    const onVisible = () => {
      if (!document.hidden) {
        cancelAnimationFrame(raf);
        raf = requestAnimationFrame(draw);
      }
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return <canvas ref={canvas} className="map" />;
}
