import { useRef, useState } from 'react';
import { FlaskConical, Plus, Trash2, Upload } from 'lucide-react';
import { Confirm, Dialog } from '@/components/Dialog';
import { useLang } from '@/components/lang-provider';
import type { AppState } from '@/lib/types';
import type { Ui } from '@/lib/ui';

const SLOW_MS = 2500;

function entries(text: string): number {
  return text.split(/[\r\n,]+/).filter(line => line.trim()).length;
}

export function Proxies({ state, ui }: { state: AppState; ui: Ui }) {
  const { t } = useLang();
  const [adding, setAdding] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [text, setText] = useState('');
  const [over, setOver] = useState(false);
  const [testing, setTesting] = useState<string[]>([]);
  const file = useRef<HTMLInputElement>(null);

  const results = state.proxyTestResults || {};
  const working = state.proxies.filter(proxy => results[proxy]?.ok).length;
  const count = entries(text);

  async function add() {
    const result = await ui.act(
      () => window.iprotate.addProxies(text),
      added => t.proxies.messages.added(added.added?.length ?? 0, added.rejected?.length ?? 0),
      t.proxies.messages.addFailed
    );
    if (!result.added?.length) return; // keep the text, so it can be corrected
    setText('');
    setAdding(false);
  }

  /** A file lands in the text box first, so you see what is about to be added. */
  async function read(found: File | undefined) {
    if (!found) return;
    const content = await found.text();
    if (entries(content) === 0) ui.say(t.proxies.messages.noneInFile(found.name), true);
    else setText(current => [current.trim(), content.trim()].filter(Boolean).join('\n'));
  }

  async function test(proxy: string) {
    setTesting(current => [...current, proxy]);
    await window.iprotate.testProxy(proxy); // the outcome is stored, and comes back with the state
    await ui.refresh();
    setTesting(current => current.filter(item => item !== proxy));
  }

  function status(proxy: string): [string, string] {
    const result = results[proxy];
    if (testing.includes(proxy)) return ['', t.proxies.statusTesting];
    if (result && !result.ok) return ['bad', t.proxies.statusFailed];
    if (proxy === state.currentProxy && state.running) return ['good', t.proxies.statusActive];
    if (!result) return ['', t.proxies.statusSaved];
    return (result.latency ?? 0) > SLOW_MS
      ? ['warn', t.proxies.statusSlow]
      : ['good', t.proxies.statusWorking];
  }

  return (
    <>
      <header>
        <div>
          <h1>{t.proxies.title}</h1>
          <p>{t.proxies.subtitle(state.proxies.length, working)}</p>
        </div>
        <button
          className="btn"
          disabled={!state.proxies.length}
          onClick={() => setConfirm(true)}
        >
          <Trash2 />
          {t.proxies.clearAll}
        </button>
        <button
          className="btn"
          disabled={!state.proxies.length || ui.busy}
          onClick={() =>
            void ui.act(
              () => window.iprotate.testAllProxies(),
              done => t.proxies.messages.tested(done.testedCount, done.workingCount),
              t.proxies.messages.testFailed
            )
          }
        >
          <FlaskConical />
          {t.proxies.testAll}
        </button>
        <button className="btn main" onClick={() => setAdding(true)}>
          <Plus />
          {t.proxies.add}
        </button>
      </header>

      {state.proxies.length === 0 ? (
        <p className="empty">{t.proxies.empty(state.torPort)}</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>{t.proxies.address}</th>
              <th>{t.proxies.country}</th>
              <th>{t.proxies.status}</th>
              <th aria-label={t.proxies.actions} />
            </tr>
          </thead>
          <tbody>
            {state.proxies.map(proxy => {
              const result = results[proxy];
              const [tone, label] = status(proxy);
              return (
                <tr key={proxy}>
                  <td className="long">{proxy}</td>
                  <td>{(result?.ok && result.country) || '—'}</td>
                  <td>
                    <span className={`tag ${tone}`} title={result?.error || undefined}>
                      {label}
                    </span>
                    {result?.ok && result.latency ? <small>{result.latency} ms</small> : null}
                  </td>
                  <td className="tools">
                    <button
                      aria-label={`${t.proxies.testAria}: ${proxy}`}
                      title={t.proxies.testTitle}
                      disabled={testing.includes(proxy)}
                      onClick={() => void test(proxy)}
                    >
                      <FlaskConical />
                    </button>
                    <button
                      aria-label={`${t.proxies.removeAria}: ${proxy}`}
                      title={t.proxies.removeTitle}
                      onClick={() =>
                        void ui.act(
                          () => window.iprotate.removeProxy(proxy),
                          t.proxies.messages.removed,
                          t.proxies.messages.removeFailed
                        )
                      }
                    >
                      <Trash2 />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {state.running && state.proxies.length ? <p className="quiet">{t.proxies.note}</p> : null}

      {adding ? (
        <Dialog wide title={t.proxies.addTitle} text={t.proxies.addSub} onClose={() => setAdding(false)}>
          <textarea
            className={over ? 'over' : undefined}
            spellCheck={false}
            autoFocus
            value={text}
            placeholder={t.proxies.placeholder}
            aria-label={t.proxies.hint}
            onChange={event => setText(event.target.value)}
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
          />
          <p className="quiet">{t.proxies.hint}</p>
          <footer>
            <button className="btn start" onClick={() => file.current?.click()}>
              <Upload />
              {t.proxies.upload}
            </button>
            <button className="btn" onClick={() => setAdding(false)}>
              {t.common.cancel}
            </button>
            <button className="btn main" disabled={ui.busy || count === 0} onClick={() => void add()}>
              {t.proxies.addButton(count)}
            </button>
          </footer>
          <input
            ref={file}
            type="file"
            accept=".txt,.json,.csv,.list,.conf,text/plain,application/json"
            hidden
            onChange={event => {
              void read(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
        </Dialog>
      ) : null}

      {confirm ? (
        <Confirm
          title={t.proxies.confirmTitle}
          text={t.proxies.confirmBody(state.proxies.length)}
          action={t.proxies.confirmLabel}
          onClose={() => setConfirm(false)}
          onConfirm={() =>
            void ui.act(
              () => window.iprotate.clearProxies(),
              t.proxies.messages.cleared,
              t.proxies.messages.clearFailed
            )
          }
        />
      ) : null}
    </>
  );
}
