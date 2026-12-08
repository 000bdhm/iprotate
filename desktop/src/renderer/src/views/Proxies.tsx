import { useEffect, useRef, useState } from 'react';
import { FlaskConical, Trash2, Upload } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { useLang } from '@/components/lang-provider';
import type { AppState, ProxyTestRecord } from '@/lib/types';

type Result =
  | { status: 'testing' }
  | { status: 'ok'; ip?: string; country?: string; org?: string; latency?: number }
  | { status: 'fail'; error?: string };

type StatusKey = 'active' | 'saved' | 'testing' | 'failed' | 'slow' | 'working';

const MIME = '.txt,.json,.csv,.list,.conf,text/plain,application/json';

function fromRecord(record: ProxyTestRecord | undefined): Result | undefined {
  if (!record) return undefined;
  return record.ok
    ? {
        status: 'ok',
        ip: record.ip ?? undefined,
        country: record.country ?? undefined,
        org: record.org ?? undefined,
        latency: record.latency,
      }
    : { status: 'fail', error: record.error ?? undefined };
}

function lines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#'));
}

export function Proxies({
  state,
  onRefresh,
}: {
  state: AppState;
  onRefresh: () => Promise<void>;
}) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<'man' | 'up'>('man');
  const [text, setText] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [results, setResults] = useState<Record<string, Result>>(() => {
    const seed: Record<string, Result> = {};
    for (const [url, record] of Object.entries(state.proxyTestResults || {})) {
      const mapped = fromRecord(record);
      if (mapped) seed[url] = mapped;
    }
    return seed;
  });
  const file = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  const valid = lines(text).length;
  const working = Object.values(results).filter(result => result.status === 'ok').length;

  async function add(raw: string) {
    if (!lines(raw).length) {
      setMsg(t.proxies.messages.noValid);
      return;
    }

    setBusy(true);
    const result = await window.iprotate.addProxies(raw);
    setBusy(false);

    if (!result.ok) {
      setMsg(result.error || t.proxies.messages.addFailed);
      return;
    }

    setMsg(t.proxies.messages.added(result.added?.length ?? 0, result.rejected?.length ?? 0));
    setText('');
    await onRefresh();
    window.setTimeout(() => setOpen(false), 900);
  }

  async function remove(proxy: string) {
    const result = await window.iprotate.removeProxy(proxy);
    if (!result.ok) setMsg(result.error || t.proxies.messages.removeFailed);
    else setMsg(t.proxies.messages.removed);
    setResults(current => {
      const next = { ...current };
      delete next[proxy];
      return next;
    });
    await onRefresh();
  }

  async function test(proxy: string) {
    setResults(current => ({ ...current, [proxy]: { status: 'testing' } }));
    const result = await window.iprotate.testProxy(proxy);
    setResults(current => ({
      ...current,
      [proxy]: result.ok
        ? {
            status: 'ok',
            ip: result.ip,
            country: result.country,
            org: result.org,
            latency: result.latency,
          }
        : { status: 'fail', error: result.error },
    }));
  }

  async function testAll() {
    if (busy) return;
    setBusy(true);
    const result = await window.iprotate.testAllProxies();
    setBusy(false);

    if (!result.ok) {
      setMsg(result.error || t.proxies.messages.testFailed);
      return;
    }

    setResults(current => {
      const next = { ...current };
      for (const item of result.results) {
        const url = item.proxy || item.url;
        if (!url) continue;
        next[url] = item.ok
          ? {
              status: 'ok',
              ip: item.ip,
              country: item.country,
              org: item.org,
              latency: item.latency,
            }
          : { status: 'fail', error: item.error };
      }
      return next;
    });
    setMsg(t.proxies.messages.tested(result.testedCount, result.workingCount));
    await onRefresh();
  }

  async function clear() {
    const result = await window.iprotate.clearProxies();
    setConfirmClear(false);
    setMsg(result.ok ? t.proxies.messages.cleared : result.error || t.proxies.messages.clearFailed);
    setResults({});
    await onRefresh();
  }

  async function read(found: File | undefined) {
    if (!found) return;
    const content = await found.text();
    const found2 = lines(content);
    if (!found2.length) {
      setMsg(t.proxies.messages.noneInFile(found.name));
      return;
    }
    setMsg(t.proxies.messages.read(found2.length, found.name));
    await add(content);
  }

  function status(proxy: string): StatusKey {
    const result = results[proxy];
    if (!result) return proxy === state.currentProxy ? 'active' : 'saved';
    if (result.status === 'testing') return 'testing';
    if (result.status === 'fail') return 'failed';
    return result.latency && result.latency > 2500 ? 'slow' : 'working';
  }

  const statusLabel: Record<StatusKey, string> = {
    active: t.proxies.statusActive,
    saved: t.proxies.statusSaved,
    testing: t.proxies.statusTesting,
    failed: t.proxies.statusFailed,
    slow: t.proxies.statusSlow,
    working: t.proxies.statusWorking,
  };

  return (
    <>
      <h1>{t.proxies.title}</h1>
      <div className="sub">{t.proxies.subtitle(state.proxies.length, working)}</div>

      <div className="tb">
        <button className="b" onClick={() => setOpen(true)}>
          {t.proxies.add}
        </button>
        <button className="b" disabled={!state.proxies.length || busy} onClick={() => void testAll()}>
          {t.proxies.testAll}
        </button>
        <button className="b" disabled={!state.proxies.length} onClick={() => setConfirmClear(true)}>
          {t.proxies.clearAll}
        </button>
      </div>

      {msg ? <div className="sub" style={{ marginBottom: 10 }}>{msg}</div> : null}

      <table>
        <thead>
          <tr>
            <th>{t.proxies.address}</th>
            <th>{t.proxies.country}</th>
            <th>{t.proxies.status}</th>
            <th style={{ textAlign: 'right' }}>{t.proxies.actions}</th>
          </tr>
        </thead>
        <tbody>
          {state.proxies.length === 0 ? (
            <tr>
              <td colSpan={4} className="sub">
                {t.proxies.empty(state.torPort)}
              </td>
            </tr>
          ) : (
            state.proxies.map(proxy => {
              const result = results[proxy];
              const key = status(proxy);
              return (
                <tr key={proxy}>
                  <td className="mono" style={{ overflowWrap: 'anywhere' }}>
                    {proxy}
                  </td>
                  <td>{result?.status === 'ok' ? result.country || '—' : '—'}</td>
                  <td>
                    <span
                      className={`status${key === 'working' || key === 'active' ? ' ok' : ''}${
                        key === 'failed' ? ' bad' : ''
                      }`}
                      title={result?.status === 'ok' && result.latency ? `${result.latency} ms` : undefined}
                    >
                      {statusLabel[key]}
                    </span>
                  </td>
                  <td>
                    <div className="mini">
                      <button
                        aria-label={t.proxies.testAria}
                        title={t.proxies.testTitle}
                        disabled={result?.status === 'testing'}
                        onClick={() => void test(proxy)}
                      >
                        <FlaskConical />
                      </button>
                      <button
                        aria-label={t.proxies.removeAria}
                        title={t.proxies.removeTitle}
                        onClick={() => void remove(proxy)}
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>

      <div className={`mod${open ? ' on' : ''}`} onClick={event => {
        if (event.target === event.currentTarget) setOpen(false);
      }}>
        <div className="mbox" role="dialog" aria-modal="true" aria-label={t.proxies.addTitle}>
          <h1>{t.proxies.addTitle}</h1>
          <div className="sub">{t.proxies.addSub}</div>

          <div className="mt">
            <button className={tab === 'man' ? 'on' : ''} onClick={() => setTab('man')}>
              {t.proxies.typeIn}
            </button>
            <button className={tab === 'up' ? 'on' : ''} onClick={() => setTab('up')}>
              {t.proxies.upload}
            </button>
          </div>

          <div className={`mp${tab === 'man' ? ' on' : ''}`}>
            <textarea
              className="pta"
              spellCheck={false}
              value={text}
              onChange={event => setText(event.target.value)}
              placeholder={t.proxies.placeholder}
              aria-label={t.proxies.hint}
            />
            <div className="mh">
              <span>{t.proxies.hint}</span>
              <span>{t.proxies.valid(valid)}</span>
            </div>
          </div>

          <div className={`mp${tab === 'up' ? ' on' : ''}`}>
            <div
              className={`dz${over ? ' over' : ''}`}
              tabIndex={0}
              role="button"
              onClick={() => file.current?.click()}
              onKeyDown={event => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  file.current?.click();
                }
              }}
              onDragOver={event => {
                event.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={event => {
                event.preventDefault();
                setOver(false);
                void read(event.dataTransfer.files[0]);
              }}
            >
              <Upload />
              <b>{t.proxies.drop}</b>
              <span>{t.proxies.browse}</span>
              <span style={{ fontSize: 11, marginTop: 10, color: 'var(--dim)' }}>
                .txt · .json · .csv · .list · .conf
              </span>
            </div>
          </div>

          <div className="mf">
            <span className="sub">{msg}</span>
            <button className="b" onClick={() => setOpen(false)}>
              {t.common.cancel}
            </button>
            <button
              className="b pr"
              style={tab === 'up' ? { display: 'none' } : undefined}
              disabled={busy || valid === 0}
              onClick={() => void add(text)}
            >
              {t.proxies.addButton}
            </button>
          </div>

          <input
            ref={file}
            type="file"
            accept={MIME}
            hidden
            onChange={event => {
              void read(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </div>
      </div>

      {state.running ? (
        <div className="sub" style={{ marginTop: 14 }}>
          {t.proxies.note}
        </div>
      ) : null}

      {confirmClear ? (
        <ConfirmDialog
          title={t.proxies.confirmTitle}
          message={t.proxies.confirmBody(state.proxies.length)}
          confirmLabel={t.proxies.confirmLabel}
          danger
          onCancel={() => setConfirmClear(false)}
          onConfirm={() => void clear()}
        />
      ) : null}
    </>
  );
}
