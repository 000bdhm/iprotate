import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './bridge';
import type { AppState, HistoryEntry } from './types';

/** Polls the engine once a second while the app is on screen. */
export function useAppState() {
  const [state, setState] = useState<AppState | null>(null);
  const [down, setDown] = useState(false);
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const s = await api.getState();
      if (alive.current) {
        setState(s);
        setDown(false);
      }
    } catch {
      if (alive.current) setDown(true);
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    void refresh();
    const id = setInterval(() => {
      if (!document.hidden) void refresh();
    }, 1000);
    const onVisible = () => {
      if (!document.hidden) void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive.current = false;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refresh]);

  return { state, down, refresh };
}

/** The rotation history, refetched only when the engine says it changed. */
export function useHistory(rev: number | undefined) {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  useEffect(() => {
    if (rev === undefined) return;
    let cancelled = false;
    api
      .getHistory({ limit: 300 })
      .then((r) => {
        if (!cancelled && r.ok) setEntries(r.entries);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [rev]);
  return entries;
}

/** Bytes per second from two readings of a running total. */
export function useRate(total: number | undefined, active: boolean) {
  const last = useRef<{ t: number; v: number } | null>(null);
  const [rate, setRate] = useState(0);
  useEffect(() => {
    if (!active || total === undefined) {
      last.current = null;
      setRate(0);
      return;
    }
    const now = Date.now();
    const prev = last.current;
    if (prev && now > prev.t) {
      const r = ((total - prev.v) * 1000) / (now - prev.t);
      setRate(r < 0 ? 0 : r);
    }
    last.current = { t: now, v: total };
  }, [total, active]);
  return rate;
}
