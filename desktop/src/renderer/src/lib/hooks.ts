import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppState } from '@/lib/types';

export function useIprotate() {
  const [state, setState] = useState<AppState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const next = await window.iprotate.getState();
      // Every IPC handler answers { ok: false, error } when the main process
      // fails. Treating that as state lets the views crash into a blank window.
      const failure = next as unknown as { ok?: boolean; error?: string };
      if (failure && failure.ok === false) {
        throw new Error(failure.error || 'The main process could not build the app state.');
      }
      setState(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 2000);
    return () => window.clearInterval(id);
  }, [refresh]);

  return { state, error, refresh };
}
