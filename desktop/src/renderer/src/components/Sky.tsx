import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Glass } from '@/components/Glass';
import { LAND_ROWS, LAND_STEP, LAND_TOP } from '@/lib/landmask';
import { skyTone, sunAltitude, sunPoint, wrap, type Point } from '@/lib/sky';

const SPREAD = 1.35; // the world is wider than the window, so the exit can sit in the centre
const TOP = 16;
const FLIGHT_MS = 2600;

// Until there is an exit, the sky is roughly your own: the clock's offset gives the longitude.
const HOME: Point = { lat: 38, lon: wrap(-new Date().getTimezoneOffset() / 4) };

/** Land as points, one per `step` cells of the grid. */
function landDots(step: number): Point[] {
  const dots: Point[] = [];
  for (let r = 0; r < LAND_ROWS.length; r += step) {
    for (let c = 0; c < LAND_ROWS[0].length; c += step) {
      const land = LAND_ROWS.slice(r, r + step).some(row => row.slice(c, c + step).includes('1'));
      if (land) {
        dots.push({
          lat: LAND_TOP - (r + step / 2) * LAND_STEP,
          lon: -180 + (c + step / 2) * LAND_STEP,
        });
      }
    }
  }
  return dots;
}

const ease = (k: number) => 1 - (1 - Math.min(1, Math.max(0, k))) ** 3;

export function Sky({
  place,
  from,
  label,
  detail,
  floor,
}: {
  place: Point | null;
  from: Point | null;
  label: string;
  detail: number;
  /** Height the glass sill covers at the bottom; the exit is kept above it. */
  floor: number;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const pin = useRef<HTMLDivElement>(null);
  const camera = useRef({ lon: HOME.lon, top: TOP });
  const flown = useRef('');
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [now, setNow] = useState(() => Date.now());

  const key = place ? `${place.lat},${place.lon}` : '';
  const origin = from ? `${from.lat},${from.lon}` : '';
  const altitude = Math.round(sunAltitude(place ?? HOME, sunPoint(now)));

  // On the root, because the glass is tinted by the same sky.
  useLayoutEffect(() => {
    for (const [band, colour] of Object.entries(skyTone(altitude))) {
      document.documentElement.style.setProperty(`--${band}`, colour);
    }
  }, [altitude]);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setSize({ w: entry.contentRect.width, h: entry.contentRect.height })
    );
    observer.observe(stage.current!);
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => {
      observer.disconnect();
      window.clearInterval(id);
    };
  }, []);

  // Draws once and stops. Frames only run while the camera flies to a new exit,
  // so an idle window costs nothing even with glass over it.
  useEffect(() => {
    const { w, h } = size;
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !w || !h) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.current!.width = Math.round(w * dpr);
    canvas.current!.height = Math.round(h * dpr);

    const step = Math.min(4, Math.max(1, 5 - detail));
    const scale = (w * SPREAD) / 360;
    const radius = Math.max(0.9, LAND_STEP * step * scale * 0.23);
    const sun = sunPoint(now);

    // Five brightness groups, so thousands of dots cost five fills.
    const groups: Point[][] = [[], [], [], [], []];
    for (const dot of landDots(step)) {
      const day = Math.min(1, Math.max(0, (sunAltitude(dot, sun) + 10) / 24));
      groups[Math.round(day * 4)].push(dot);
    }

    const target = {
      lon: (place ?? HOME).lon,
      top: place ? Math.min(TOP, h - floor - 96 - (LAND_TOP - place.lat) * scale) : TOP,
    };
    const start = { ...camera.current };
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const flying = key !== flown.current && !still;
    flown.current = key;

    const draw = (t: number) => {
      const glide = ease(t / 0.75);
      const cam = {
        lon: start.lon + wrap(target.lon - start.lon) * glide,
        top: start.top + (target.top - start.top) * glide,
      };
      camera.current = cam;
      const spot = (at: Point): [number, number] => [
        w / 2 + wrap(at.lon - cam.lon) * scale,
        cam.top + (LAND_TOP - at.lat) * scale,
      ];
      const exit = place ? spot(place) : null;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      groups.forEach((dots, level) => {
        const day = level / 4;
        ctx.fillStyle = `rgb(255 ${Math.round(214 + 41 * day)} ${Math.round(160 + 95 * day)} / ${0.26 + 0.42 * day})`;
        ctx.beginPath();
        for (const dot of dots) {
          const [x, y] = spot(dot);
          if (x < -9 || x > w + 9 || y < -9 || y > h + 9) continue;
          ctx.moveTo(x + radius, y);
          ctx.arc(x, y, radius, 0, 6.2832);
        }
        ctx.fill();
      });

      if (!exit) return;

      if (from) {
        // Measured from the exit, so the arc always takes the short way round.
        const ax = exit[0] + wrap(from.lon - place!.lon) * scale;
        const ay = cam.top + (LAND_TOP - from.lat) * scale;
        const bx = (ax + exit[0]) / 2;
        const by = Math.min(ay, exit[1]) - Math.abs(exit[0] - ax) * 0.26;
        const reach = ease((t - 0.1) / 0.6);

        ctx.strokeStyle = 'rgb(255 255 255 / .85)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(ax, ay, 4, 0, 6.2832);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(ax, ay);
        for (let s = 1; s <= 64; s++) {
          const u = (s / 64) * reach;
          ctx.lineTo(
            (1 - u) ** 2 * ax + 2 * (1 - u) * u * bx + u * u * exit[0],
            (1 - u) ** 2 * ay + 2 * (1 - u) * u * by + u * u * exit[1]
          );
        }
        ctx.stroke();
      }

      // Landing: a ring of light runs out through the land.
      const ring = (t - 0.6) / 0.4;
      if (ring > 0 && ring < 1) {
        ctx.fillStyle = `rgb(255 255 255 / ${1 - ring})`;
        ctx.beginPath();
        for (const dot of groups.flat()) {
          const [x, y] = spot(dot);
          if (Math.abs(Math.hypot(x - exit[0], y - exit[1]) - ring * 420) > 26) continue;
          ctx.moveTo(x + radius * 1.35, y);
          ctx.arc(x, y, radius * 1.35, 0, 6.2832);
        }
        ctx.fill();
      }

      if (pin.current) {
        pin.current.style.transform = `translate(${exit[0]}px, ${exit[1]}px)`;
        pin.current.classList.toggle('landed', t >= 0.6);
      }
    };

    if (!flying) {
      draw(1);
      return;
    }

    let frame = 0;
    const began = performance.now();
    const tick = (time: number) => {
      const t = Math.min(1, Math.max(0, (time - began) / FLIGHT_MS));
      draw(t);
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
    // `place` and `from` are rebuilt on every poll; their keys say when they really changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, origin, size, detail, now, floor]);

  return (
    <div ref={stage} className="sky" aria-hidden="true">
      <canvas ref={canvas} />
      {place ? (
        <div ref={pin} className="pin">
          <i />
          {label ? (
            <Glass key={label} className="chip">
              <b>{label}</b>
            </Glass>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
