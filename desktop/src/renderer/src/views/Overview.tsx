import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, RefreshCw } from 'lucide-react';
import { MapCanvas, type MapPoint } from '@/components/MapCanvas';
import { useLang } from '@/components/lang-provider';
import { cleanOutput, routeLabel } from '@/lib/format';
import type { AppState } from '@/lib/types';

const SAMPLES = 90;

function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Shrinks the headline address so a long IPv6 value fits the panel instead of being clipped. */
function ipSize(ip: string): React.CSSProperties | undefined {
  if (ip.length <= 15) return undefined;
  return { fontSize: Math.max(14, Math.floor(340 / (ip.length * 0.6))) };
}

/** Live throughput, streamed through the current route once a second. */
function Bandwidth({ connected, live }: { connected: boolean; live: boolean }) {
  const { t } = useLang();
  const cv = useRef<HTMLCanvasElement>(null);
  const [samples, setSamples] = useState<number[]>(() => Array(SAMPLES).fill(0));
  const [last, setLast] = useState<number | null>(null);

  useEffect(() => {
    if (!connected || !live) {
      setSamples(Array(SAMPLES).fill(0));
      setLast(null);
      void window.iprotate.stopSpeedWatch();
      return;
    }

    let alive = true;
    const off = window.iprotate.onSpeedSample(sample => {
      if (!alive || !sample.ok || typeof sample.mbps !== 'number') return;
      setLast(sample.mbps);
      setSamples(current => [...current.slice(1), sample.mbps as number]);
    });

    // The window keeps a hidden renderer alive, so stop the 25 MB download
    // while the app sits in the tray and resume when it comes back.
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') void window.iprotate.stopSpeedWatch();
      else void window.iprotate.startSpeedWatch();
    };

    document.addEventListener('visibilitychange', onVisibility);
    void window.iprotate.startSpeedWatch();

    return () => {
      alive = false;
      off();
      document.removeEventListener('visibilitychange', onVisibility);
      void window.iprotate.stopSpeedWatch();
    };
  }, [connected, live]);

  useEffect(() => {
    const el = cv.current;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) return;

    const draw = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (!w || !h) return;

      el.width = Math.round(w * dpr);
      el.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      ctx.strokeStyle = '#242424';
      ctx.lineWidth = 1;
      for (let g = 1; g < 4; g++) {
        ctx.beginPath();
        ctx.moveTo(0, (h * g) / 4);
        ctx.lineTo(w, (h * g) / 4);
        ctx.stroke();
      }

      const max = Math.max(0.5, ...samples);
      const gradient = ctx.createLinearGradient(0, 0, 0, h);
      gradient.addColorStop(0, 'rgba(255,255,255,.35)');
      gradient.addColorStop(1, 'rgba(255,255,255,0)');

      ctx.beginPath();
      samples.forEach((value, index) => {
        const x = (index / (samples.length - 1)) * w;
        const y = h - 4 - (value / max) * (h - 12);
        if (index) ctx.lineTo(x, y);
        else ctx.moveTo(x, y);
      });
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.lineTo(w, h);
      ctx.lineTo(0, h);
      ctx.fillStyle = gradient;
      ctx.fill();
    };

    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(el);
    return () => observer.disconnect();
  }, [samples]);

  return (
    <div className="bw">
      <h3>
        <span>{connected && live ? t.overview.bandwidthLive : t.overview.bandwidth}</span>
        <b>{last === null ? '—' : `${last.toFixed(1)} Mb/s`}</b>
      </h3>
      <canvas ref={cv} />
    </div>
  );
}

export function Overview({
  state,
  busy,
  error,
  mapDetail,
  live,
  onToggle,
  onChange,
}: {
  state: AppState;
  busy: boolean;
  error: string | null;
  mapDetail: number;
  live: boolean;
  onToggle: () => void;
  onChange: () => void;
}) {
  const { t } = useLang();
  const running = state.running;
  const connected = state.connected && running;
  const active = state.running || state.starting;

  const rotations = useMemo(
    () => state.history.filter(entry => entry.event === 'rotation'),
    [state.history]
  );

  const recent = useMemo(() => {
    const seen = new Set<string>();
    const unique: typeof rotations = [];
    for (const entry of rotations) {
      const key = entry.ip || `${entry.event}-${entry.time}`;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(entry);
      if (unique.length === 3) break;
    }
    return unique;
  }, [rotations]);

  const point = useMemo<MapPoint | null>(() => {
    if (!connected) return null;

    const lat = state.current?.lat;
    const lon = state.current?.lon;
    if (typeof lat === 'number' && typeof lon === 'number') {
      return { lat, lon, city: state.current?.city };
    }

    const match = rotations.find(entry => entry.ip && entry.ip === state.ip);
    if (match && typeof match.lat === 'number' && typeof match.lon === 'number') {
      return { lat: match.lat, lon: match.lon, city: match.city };
    }

    return null;
  }, [connected, state.current, state.ip, rotations]);

  const previous = useMemo<MapPoint | null>(() => {
    const match =
      rotations.find(entry => entry.ip && entry.ip !== state.ip) ?? rotations[1];
    if (match && typeof match.lat === 'number' && typeof match.lon === 'number') {
      return { lat: match.lat, lon: match.lon, city: match.city };
    }
    return null;
  }, [rotations, state.ip]);

  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const nextIn =
    connected && state.lastRotation
      ? Math.max(0, Math.ceil((state.lastRotation + state.interval * 1000 - now) / 1000))
      : null;

  const failure = state.lastExit && !active ? cleanOutput(state.lastExit.output) : '';
  const rawFailureLine =
    failure
      .split('\n')
      .map(line => line.trim())
      .filter(line => line && !/^\[info\]/i.test(line))
      .pop() || (state.lastExit ? t.overview.failures.exitCode(state.lastExit.code) : '');

  function mapFailureMessage(raw: string) {
    const lower = raw.toLowerCase();
    if (lower.includes('tor') && (lower.includes('not found') || lower.includes('missing') || lower.includes('enoent'))) {
      return t.overview.failures.torMissing;
    }
    if (lower.includes('port') && lower.includes('in use')) {
      return t.overview.failures.portInUse(state.torPort);
    }
    if (lower.includes('bootstrap') && lower.includes('timeout')) {
      return t.overview.failures.bootstrapTimeout;
    }
    if (lower.includes('dead proxy') || lower.includes('proxy failed') || lower.includes('connection refused')) {
      return t.overview.failures.deadProxy;
    }
    if (lower.includes('econnrefused')) {
      return t.overview.failures.connectionRefused;
    }
    if (lower.includes('timeout') || lower.includes('timed out')) {
      return t.overview.failures.timeout;
    }
    if (lower.includes('invalid proxy') || lower.includes('bad proxy')) {
      return t.overview.failures.invalidProxy;
    }
    return raw;
  }

  const failureLine = rawFailureLine ? mapFailureMessage(rawFailureLine) : '';

  const needsSetup =
    !active && !state.tor.installed && !state.tor.running && state.proxies.length === 0;

  const shownIp = state.ip && connected ? state.ip : '---.---.---.---';

  const location = connected
    ? [state.current?.city || state.country, state.countryCode, state.currentProxy ? routeLabel(state.currentProxy) : `Tor · 127.0.0.1:${state.torPort}`]
        .filter(Boolean)
        .join(' · ')
          : active
      ? state.tor.running && state.tor.bootstrap !== null
        ? t.overview.connectingBoot(state.tor.bootstrap)
        : t.overview.firstExit
      : needsSetup
        ? t.overview.torMissing
        : failureLine || t.overview.slideToChoose;

  const previousEntry =
    rotations.find(entry => entry.ip && entry.ip !== state.ip) ?? rotations[1] ?? null;
  const was = connected && previousEntry ? previousEntry : null;

  const sw = useRef<HTMLDivElement>(null);
  const kn = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ x: number; moved: boolean } | null>(null);

  function toggle() {
    if (busy) return;
    onToggle();
  }

  function onPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    drag.current = { x: event.clientX, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    const element = sw.current;
    if (!current || !element) return;

    const delta = event.clientX - current.x;
    if (Math.abs(delta) > 4) {
      current.moved = true;
      element.classList.add('drag');
    }
    if (current.moved && kn.current) {
      const max = element.clientWidth - 54;
      const base = running ? max : 4;
      kn.current.style.left = `${Math.max(4, Math.min(max, base + delta))}px`;
    }
  }

  function onPointerUp(event: React.PointerEvent<HTMLDivElement>) {
    const current = drag.current;
    const element = sw.current;
    drag.current = null;
    if (!current || !element) return;

    const delta = event.clientX - current.x;
    element.classList.remove('drag');
    if (kn.current) kn.current.style.left = '';

    const width = element.clientWidth;
    const passed = !running ? delta > width * 0.4 : delta < -width * 0.4;
    if (current.moved && passed) toggle();
  }

  return (
    <div className="home">
      <MapCanvas point={point} from={previous} running={running} detail={mapDetail} />

      <div className="panel">
        <div className="st">
          {connected ? (
            <>
              <b>{t.overview.routing}</b>
              {state.country ? ` · ${state.country}` : ''}
            </>
          ) : active ? (
            <>
              <b>{t.overview.connectingTo}</b>
              {state.tor.running && state.tor.bootstrap !== null
                ? ` · ${t.overview.bootstrapped(state.tor.bootstrap)}`
                : ''}
            </>
          ) : (
            t.overview.notRouting
          )}
        </div>

        <div
          className={`ip${state.ip && connected ? '' : ' off'}`}
          style={ipSize(shownIp)}
          title={shownIp}
        >
          {shownIp}
        </div>

        <div className="loc">{location}</div>

        {was ? (
          <div className="was">
            <span className="tag">{t.overview.was}</span>
            {was.ip ? <s>{was.ip}</s> : null}
            <span>{was.city || was.country || ''}</span>
          </div>
        ) : null}

        <div
          ref={sw}
          className={`sw2${active ? ' on' : ''}`}
          role="switch"
          aria-checked={active}
          aria-label={running ? t.overview.stopRouting : t.overview.startRouting}
          tabIndex={0}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onKeyDown={event => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              toggle();
            }
          }}
        >
          <span className="tk">
            {connected ? t.overview.slideToStop : active ? t.overview.connecting : t.overview.slideToStart}
          </span>
          <span className="kn" ref={kn} />
        </div>

        <div className="acts">
          <button className="b" disabled={!connected || busy} onClick={onChange}>
            {busy && connected ? <Loader2 className="spin" /> : <RefreshCw />}
            {t.overview.changeIp}
          </button>
          <span className="sub">
            {nextIn === null
              ? t.overview.changesEvery(state.interval)
              : nextIn === 0
                ? t.overview.changingNow
                : t.overview.nextChange(nextIn)}
            {connected && state.lastRotation ? ` · ${clock((now - state.lastRotation) / 1000)}` : ''}
          </span>
        </div>

        {error ? <div className="sub err">{error}</div> : null}

        <Bandwidth connected={connected} live={live} />

        <div className="rc">
          <h3>{t.overview.recentExits}</h3>
          {recent.length === 0 ? (
            <div className="sub">{t.overview.noExits}</div>
          ) : (
            recent.map(entry => (
              <div className="row" key={`${entry.time}-${entry.ip}`}>
                <span>{entry.ip}</span>
                <span>{entry.city || entry.country || t.common.unknown}</span>
              </div>
            ))
          )}
        </div>
      </div>

      <div className="fl tr">
        <div>
          <b>
            {connected
              ? t.overview.footer.exitConnected
              : active
                ? t.overview.footer.connecting
                : t.overview.footer.idle}
          </b>
        </div>
        <div>
          {state.tor.running
            ? state.tor.bootstrap === null
              ? t.overview.footer.torRunning
              : t.overview.footer.tor(state.tor.bootstrap)
            : t.overview.footer.torStopped}
        </div>
        <div>{t.overview.footer.pool} {state.proxies.length}</div>
        <div>
          {t.overview.footer.systemWide} {state.settings.systemWide ? t.overview.footer.on : t.overview.footer.off}
        </div>
        <div>{t.overview.footer.interval(state.interval)}</div>
        <div>v{state.version}</div>
      </div>
    </div>
  );
}
