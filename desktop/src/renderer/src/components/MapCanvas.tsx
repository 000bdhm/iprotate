import { useEffect, useRef } from 'react';
import { LAND_ROWS, LAND_STEP, LAND_TOP } from '@/lib/landmask';

export interface MapPoint {
  lat: number;
  lon: number;
  city?: string | null;
}

type Dot = [number, number];

const PAD = 44;
const cache = new Map<number, Dot[]>();

/** The land grid as [lon, lat] dot centres, sampled every `ds` cells. */
function dotsFor(ds: number): Dot[] {
  const hit = cache.get(ds);
  if (hit) return hit;

  const dots: Dot[] = [];
  for (let r = 0; r < LAND_ROWS.length; r += ds) {
    for (let c = 0; c < (LAND_ROWS[0]?.length ?? 0); c += ds) {
      let land = false;
      for (let i = 0; i < ds && !land; i++) {
        const row = LAND_ROWS[r + i];
        if (!row) continue;
        for (let j = 0; j < ds; j++) {
          if (row[c + j] === '1') {
            land = true;
            break;
          }
        }
      }
      if (land) {
        dots.push([-180 + (c + ds / 2) * LAND_STEP, LAND_TOP - (r + ds / 2) * LAND_STEP]);
      }
    }
  }

  cache.set(ds, dots);
  return dots;
}

/**
 * The flat dot map from the design: quiet land dots, a glowing exit, an arc arriving from the
 * previous exit, and a sweep of light on every change.
 */
export function MapCanvas({
  point,
  from,
  running,
  detail,
}: {
  point: MapPoint | null;
  from: MapPoint | null;
  running: boolean;
  detail: number;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ point, from, running, detail });
  live.current = { point, from, running, detail };

  const anim = useRef({
    key: '',
    from: null as MapPoint | null,
    arc: 0,
    ripple: null as { r: number; f: number } | null,
    sweep: -1,
  });

  // A new exit restarts the arc, the ripple and the sweep.
  useEffect(() => {
    if (!point) {
      anim.current.key = '';
      anim.current.from = null;
      anim.current.arc = 0;
      anim.current.ripple = null;
      return;
    }

    const key = `${point.lat},${point.lon}`;
    if (key === anim.current.key) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    anim.current.key = key;
    anim.current.from = from;
    anim.current.arc = reduce ? 1 : 0;
    anim.current.ripple = reduce ? null : { r: 0, f: 1 };
    anim.current.sweep = reduce ? -1 : 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [point?.lat, point?.lon]);

  useEffect(() => {
    const stage = wrap.current;
    const cv = canvas.current;
    const ctx = cv?.getContext('2d');
    if (!stage || !cv || !ctx) return;

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let W = 0;
    let H = 0;
    let dpr = 1;
    let raf = 0;

    const resize = () => {
      const rect = stage.getBoundingClientRect();
      W = rect.width;
      H = rect.height;
      dpr = Math.min(2, window.devicePixelRatio || 1);
      cv.width = Math.max(1, Math.round(W * dpr));
      cv.height = Math.max(1, Math.round(H * dpr));
    };

    const frame = () => {
      const { point: p, running: r, detail } = live.current;
      // 1 on the slider is the lowest detail: sample every fourth cell.
      const ds = Math.min(4, Math.max(1, 5 - Math.round(detail)));
      const st = anim.current;

      if (W > 0 && H > 0) {
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, W, H);

        const MW = W - PAD * 2;
        const K = MW / 360;
        const oy = (H - LAND_ROWS.length * LAND_STEP * K) / 2;
        const px = (lon: number, lat: number): [number, number] => [
          PAD + (lon + 180) * K,
          oy + (84 - lat) * K,
        ];
        const rad = Math.max(0.8, 1.5 * ds * K * 0.34);
        const ep = p ? px(p.lon, p.lat) : null;
        const op = st.from ? px(st.from.lon, st.from.lat) : null;

        for (const [lon, lat] of dotsFor(ds)) {
          const x = PAD + (lon + 180) * K;
          const y = oy + (84 - lat) * K;
          if (x < -12 || x > W + 12 || y < -12 || y > H + 12) continue;

          let a = r ? 0.42 : 0.2;
          if (st.ripple && ep) {
            const d = Math.hypot(x - ep[0], y - ep[1]);
            const k = Math.abs(d - st.ripple.r);
            if (k < 60) a += (1 - k / 60) * 0.85 * st.ripple.f;
          }
          if (st.sweep >= 0) {
            const k = Math.abs(x - st.sweep);
            if (k < 90) a += (1 - k / 90) * 0.7;
          }
          if (ep && r) {
            const d = Math.hypot(x - ep[0], y - ep[1]);
            if (d < 70) a += (1 - d / 70) * 0.45;
          }

          ctx.fillStyle = `rgba(255,255,255,${Math.min(a, 1)})`;
          ctx.beginPath();
          ctx.arc(x, y, rad, 0, 6.283);
          ctx.fill();
        }

        ctx.font = '11px "Geist Mono Variable", monospace';

        // Where the previous exit was.
        if (r && op) {
          ctx.setLineDash([2, 3]);
          ctx.strokeStyle = 'rgba(255,255,255,.5)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(op[0], op[1], 5, 0, 6.283);
          ctx.stroke();
          ctx.setLineDash([]);

          const right = op[0] > W - 90;
          ctx.textAlign = right ? 'right' : 'left';
          ctx.font = '12px "Geist Mono Variable", monospace';
          ctx.lineJoin = 'round';
          ctx.lineWidth = 4;
          ctx.strokeStyle = '#0a0a0a';
          ctx.strokeText('was', op[0] + (right ? -12 : 12), op[1] + 4);
          ctx.fillStyle = '#e6e6e6';
          ctx.fillText('was', op[0] + (right ? -12 : 12), op[1] + 4);
          ctx.lineWidth = 1;
        }

        // The arc from the previous exit to this one.
        if (st.arc > 0 && ep && op) {
          const cxp = (op[0] + ep[0]) / 2;
          const cyp = Math.min(op[1], ep[1]) - Math.abs(ep[0] - op[0]) * 0.28;
          const steps = 60;
          const p = Math.min(1, st.arc);
          let lastX = 0;
          let lastY = 0;

          ctx.strokeStyle = 'rgba(255,255,255,.9)';
          ctx.lineWidth = 1.8;
          ctx.lineCap = 'round';
          ctx.shadowColor = '#fff';
          ctx.shadowBlur = 7;
          ctx.beginPath();
          for (let s = 0; s <= Math.round(steps * p); s++) {
            const u = s / steps;
            const bx = (1 - u) * (1 - u) * op[0] + 2 * (1 - u) * u * cxp + u * u * ep[0];
            const by = (1 - u) * (1 - u) * op[1] + 2 * (1 - u) * u * cyp + u * u * ep[1];
            if (s) ctx.lineTo(bx, by);
            else ctx.moveTo(bx, by);
            lastX = bx;
            lastY = by;
          }
          ctx.stroke();
          ctx.shadowBlur = 0;
          ctx.lineWidth = 1;

          if (p < 1) {
            ctx.fillStyle = '#fff';
            ctx.shadowColor = '#fff';
            ctx.shadowBlur = 14;
            ctx.beginPath();
            ctx.arc(lastX, lastY, 3, 0, 6.283);
            ctx.fill();
            ctx.shadowBlur = 0;
          }
        }

        // The live exit.
        if (ep && r) {
          ctx.fillStyle = '#fff';
          ctx.shadowColor = '#fff';
          ctx.shadowBlur = 18;
          ctx.beginPath();
          ctx.arc(ep[0], ep[1], 4.5, 0, 6.283);
          ctx.fill();
          ctx.shadowBlur = 0;

          if (p?.city) {
            const right = ep[0] > W - 110;
            ctx.textAlign = right ? 'right' : 'left';
            ctx.font = '12px "Geist Mono Variable", monospace';
            ctx.lineJoin = 'round';
            ctx.lineWidth = 4;
            ctx.strokeStyle = '#0a0a0a';
            ctx.strokeText(p.city.toLowerCase(), ep[0] + (right ? -14 : 14), ep[1] - 10);
            ctx.fillStyle = '#fff';
            ctx.fillText(p.city.toLowerCase(), ep[0] + (right ? -14 : 14), ep[1] - 10);
            ctx.lineWidth = 1;
          }
        }

        ctx.textAlign = 'left';

        if (st.ripple) {
          st.ripple.r += 14;
          st.ripple.f *= 0.975;
          if (st.ripple.f < 0.05) st.ripple = null;
        }
        if (st.arc < 1) st.arc = Math.min(1, st.arc + 0.022);
        if (st.sweep >= 0) {
          st.sweep += W / 70;
          if (st.sweep > W + 100) st.sweep = -1;
        }
      }

      const busy = running && !reduce;
      const animating = busy || st.arc < 1 || st.sweep >= 0 || st.ripple !== null;
      if (animating) raf = requestAnimationFrame(frame);
      else raf = 0;
    };

    const start = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };

    resize();
    const observer = new ResizeObserver(() => {
      resize();
      // Draw immediately: a rAF scheduled before the resize can be dropped
      // while the window is dragged, leaving the canvas blank until stop.
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      frame();
    });
    observer.observe(stage);

    start();
    const wake = window.setInterval(() => {
      const st = anim.current;
      const idle =
        !live.current.running && st.arc >= 1 && st.sweep < 0 && st.ripple === null;
      if (idle) start();
    }, 400);

    return () => {
      observer.disconnect();
      window.clearInterval(wake);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [running, detail]);

  return (
    <div className="stage" ref={wrap}>
      <canvas ref={canvas} />
    </div>
  );
}
