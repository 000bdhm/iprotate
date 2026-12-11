import { useState } from 'react';
import { ClipboardPaste, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { AppState } from '@/lib/types';
import { useI18n } from '@/lib/i18n';
import { hostOf, schemeOf } from '@/lib/format';
import { Flag } from '@/components/ui';
import { api } from '@/lib/bridge';

interface Props {
  state: AppState;
  toast: (m: string) => void;
  refresh: () => Promise<void>;
}

export function Proxies({ state: s, toast, refresh }: Props) {
  const { t } = useI18n();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const [testingAll, setTestingAll] = useState(false);
  const [leaving, setLeaving] = useState<Set<string>>(new Set());

  const add = async () => {
    const r = await api.addProxies({ text });
    const parts = [];
    if (r.added?.length) parts.push(t('pool.added', { n: r.added.length }));
    if (r.rejected?.length) parts.push(t('pool.rejected', { n: r.rejected.length }));
    if (parts.length) toast(parts.join(' · '));
    if (!r.rejected?.length) {
      setText('');
      setAdding(false);
    } else {
      setText(r.rejected.join('\n'));
    }
    await refresh();
  };

  const paste = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) setText((prev) => (prev ? `${prev}\n${clip}` : clip));
    } catch {
      /* clipboard access can be refused; the field can still be typed in */
    }
  };

  const test = async (url: string) => {
    setBusy((b) => new Set(b).add(url));
    try {
      await api.testProxy({ url });
    } finally {
      setBusy((b) => {
        const n = new Set(b);
        n.delete(url);
        return n;
      });
      await refresh();
    }
  };

  const testAll = async () => {
    setTestingAll(true);
    try {
      const r = await api.testAllProxies();
      toast(t('pool.testDone', { ok: r.workingCount, n: r.testedCount }));
    } finally {
      setTestingAll(false);
      await refresh();
    }
  };

  const remove = (url: string) => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      void drop(url);
      return;
    }
    setLeaving((v) => new Set(v).add(url));
    setTimeout(() => void drop(url), 200);
  };

  const drop = async (url: string) => {
    await api.removeProxy({ url });
    await refresh();
    setLeaving((v) => {
      if (!v.has(url)) return v;
      const n = new Set(v);
      n.delete(url);
      return n;
    });
  };

  const clearAll = async () => {
    await api.clearProxies();
    toast(t('pool.cleared'));
    await refresh();
  };

  return (
    <section className="screen">
      <h1 className="pg">{t('pool.title')}</h1>
      <div className="phd">
        <span>{t('proxies.count', { n: s.proxies.length })}</span>
        {s.proxies.length > 0 && (
          <button onClick={() => setEditing((v) => !v)}>{editing ? t('proxies.done') : t('proxies.edit')}</button>
        )}
      </div>

      {s.proxies.length > 0 && (
        <div className="rowacts">
          <button onClick={() => void testAll()} disabled={testingAll}>
            <RefreshCw size={14} className={testingAll ? 'spin' : ''} /> {testingAll ? t('pool.testing') : t('pool.testAll')}
          </button>
          <button onClick={() => void clearAll()}>{t('pool.clear')}</button>
        </div>
      )}

      {s.proxies.length === 0 ? (
        <p className="empty">
          {t('pool.empty')} {t('pool.emptyHint')}
        </p>
      ) : (
        <div className="rows">
          {s.proxies.map((url) => {
            const r = s.proxyTests[url];
            return (
              <div className={`item px${leaving.has(url) ? ' leaving' : ''}`} key={url}>
                <span className={`dot ${r ? (r.ok ? 'ok' : 'bad') : ''}`} aria-hidden />
                <div className="t">
                  <b className="mono">{hostOf(url)}</b>
                  <span>
                    {schemeOf(url)} ·{' '}
                    {r?.ok ? (
                      <>
                        <Flag code={r.countryCode} className="fli" /> {r.country ?? r.ip}
                        {r.latency != null ? ` · ${r.latency} ms` : ''}
                      </>
                    ) : r ? (
                      t('pool.failed')
                    ) : (
                      t('pool.untested')
                    )}
                  </span>
                </div>
                <button className="test" onClick={() => void test(url)} disabled={busy.has(url)} aria-label={t('pool.testAll')}>
                  <RefreshCw size={15} className={busy.has(url) ? 'spin' : ''} />
                </button>
                {editing && (
                  <button className="del" onClick={() => void remove(url)} aria-label={t('pool.remove')}>
                    <Trash2 size={15} />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!adding && (
        <button className="add" onClick={() => setAdding(true)}>
          <Plus size={16} /> {t('pool.add')}
        </button>
      )}

      {adding && (
        <div className="addform">
          <div className="labelrow">
            <label htmlFor="padd">{t('pool.addHint')}</label>
            <button className="paste" onClick={() => void paste()}>
              <ClipboardPaste size={14} /> {t('pool.paste')}
            </button>
          </div>
          <textarea
            id="padd"
            value={text}
            rows={5}
            placeholder={'203.0.113.7:1080\nsocks5://198.51.100.9:9050\nhttp://192.0.2.5:8080'}
            onChange={(e) => setText(e.target.value)}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
          />
          <div className="fbtn">
            <button
              onClick={() => {
                setAdding(false);
                setText('');
              }}
            >
              {t('common.cancel')}
            </button>
            <button className="primary" onClick={() => void add()} disabled={!text.trim()}>
              {t('pool.addBtn')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
