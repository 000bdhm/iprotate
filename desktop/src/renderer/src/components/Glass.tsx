import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

const RIM = 24; // how far in from the edge the pane still bends light, in px
const BEND = 40; // how far the outermost pixel reaches inward

/**
 * A displacement map for a rounded pane: neutral grey in the middle, and at the rim a
 * colour that tells the filter to fetch pixels from further inside, like a bevelled edge.
 */
function lensMap(w: number, h: number, radius: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const image = ctx.createImageData(w, h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const cx = x + 0.5 - w / 2;
      const cy = y + 0.5 - h / 2;
      const qx = Math.abs(cx) - (w / 2 - radius);
      const qy = Math.abs(cy) - (h / 2 - radius);
      const ox = Math.max(qx, 0);
      const oy = Math.max(qy, 0);
      const corner = Math.hypot(ox, oy);
      const depth = radius - corner - Math.min(Math.max(qx, qy), 0);
      const force = depth < RIM ? (1 - Math.max(depth, 0) / RIM) ** 2 : 0;
      const nx = corner > 0 ? ox / corner : qx > qy ? 1 : 0;
      const ny = corner > 0 ? oy / corner : qx > qy ? 0 : 1;

      const i = (y * w + x) * 4;
      image.data[i] = 128 - Math.sign(cx) * nx * force * 127;
      image.data[i + 1] = 128 - Math.sign(cy) * ny * force * 127;
      image.data[i + 2] = 128;
      image.data[i + 3] = 255;
    }
  }

  ctx.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

/** A pane of glass: a clear rim that refracts what is behind it, frosted in the middle. */
export function Glass({ className, children }: { className?: string; children: ReactNode }) {
  const id = `lens${useId().replace(/[^\w]/g, '')}`;
  const ref = useRef<HTMLDivElement>(null);
  const [lens, setLens] = useState<{ w: number; h: number; map: string } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current!;
    let timer = 0;
    const measure = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      if (!w || !h) return;
      const radius = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, h / 2, w / 2);
      setLens({ w, h, map: lensMap(w, h, radius) });
    };

    measure();
    // Rebuilding the map is too slow for every frame of a window resize.
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 120);
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, []);

  return (
    <div ref={ref} className={`glass ${className ?? ''}`}>
      {lens ? (
        <svg className="lens-def" aria-hidden="true">
          <filter
            id={id}
            x="0"
            y="0"
            width={lens.w}
            height={lens.h}
            filterUnits="userSpaceOnUse"
            colorInterpolationFilters="sRGB"
          >
            <feImage href={lens.map} width={lens.w} height={lens.h} result="map" />
            <feGaussianBlur in="SourceGraphic" stdDeviation="1.2" result="soft" />
            <feDisplacementMap
              in="soft"
              in2="map"
              scale={BEND * 2}
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </svg>
      ) : null}
      <span
        className="lens"
        style={lens ? { backdropFilter: `url(#${id}) saturate(1.5) brightness(1.12)` } : undefined}
      />
      <span className="frost" />
      {children}
    </div>
  );
}
