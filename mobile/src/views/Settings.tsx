import { ChevronRight, ExternalLink } from 'lucide-react';
import type { AppState } from '@/lib/types';
import { useI18n, type Lang } from '@/lib/i18n';
import { intervalLabel } from '@/lib/format';
import { api } from '@/lib/bridge';
import { Segmented, Switch } from '@/components/ui';

interface Props {
  state: AppState;
  toast: (m: string) => void;
  refresh: () => Promise<void>;
  onOpenVpnSettings: () => void;
  onOpenInterval: () => void;
}

function Pill({ value }: { value: boolean | null }) {
  const { t } = useI18n();
  return (
    <span className={`pill${value === null ? '' : value ? ' good' : ' bad'}`}>
      {value === null ? t('set.unknown') : value ? t('common.on') : t('common.off')}
    </span>
  );
}

export function Settings({ state: s, toast, refresh, onOpenVpnSettings, onOpenInterval }: Props) {
  const { t, lang, setLang } = useI18n();

  const save = async (patch: Parameters<typeof api.saveSettings>[0]) => {
    await api.saveSettings(patch);
    await refresh();
  };

  const isIOS = s.platform === 'ios';
  const warn = !isIOS && (s.system.alwaysOn === false || s.system.lockdown === false);

  return (
    <section className="screen">
      <h1 className="pg">{t('set.title')}</h1>

      {warn && (
        <div className="warn" role="status">
          <b>⚠ {t('set.vpnWarnTitle')}</b>
          {t('set.vpnWarnBody')}
        </div>
      )}

      {isIOS ? (
        <div className="warn" role="status">
          <b>{t('set.iosTitle')}</b>
          {t('set.iosBody')}
        </div>
      ) : (
        <>
          <h4>{t('set.protection')}</h4>
          <div className="set-row">
            <div className="t">
              <b>{t('set.killswitch')}</b>
              <span>{t('set.killswitchDesc')}</span>
            </div>
            <Switch
              checked={s.killswitch}
              label={t('set.killswitch')}
              onChange={(v) => void api.setKillswitch({ enabled: v }).then(refresh)}
            />
          </div>
          <div className="set-row">
            <div className="t">
              <b>{t('set.alwaysOn')}</b>
              <span>{t('set.alwaysOnDesc')}</span>
            </div>
            <div className="val">
              <Pill value={s.system.alwaysOn} />
              <button className="linkbtn" onClick={onOpenVpnSettings}>
                {t('set.open')} <ExternalLink size={13} />
              </button>
            </div>
          </div>
          <div className="set-row">
            <div className="t">
              <b>{t('set.lockdown')}</b>
              <span>{t('set.system')}</span>
            </div>
            <Pill value={s.system.lockdown} />
          </div>
        </>
      )}

      <h4>{t('set.rotation')}</h4>
      <button className="set-row" onClick={onOpenInterval}>
        <div className="t">
          <b>{t('set.rotateEvery')}</b>
          <span>{t('set.rotateDesc')}</span>
        </div>
        <span className="val">
          {intervalLabel(s.interval, t)} <ChevronRight size={16} />
        </span>
      </button>
      <div className="set-row">
        <div className="t">
          <b>{t('set.drop')}</b>
          <span>{t('set.dropDesc')}</span>
        </div>
        <Switch checked={s.dropOnRotate} label={t('set.drop')} onChange={(v) => void save({ dropOnRotate: v })} />
      </div>

      <h4>{t('set.general')}</h4>
      <div className="set-row col">
        <div className="t">
          <b>{t('set.language')}</b>
        </div>
        <Segmented<Lang>
          value={lang}
          onChange={setLang}
          options={[
            { value: 'en', label: 'English' },
            { value: 'tr', label: 'Türkçe' },
          ]}
        />
      </div>
      <button
        className="set-row"
        onClick={() =>
          void api.clearHistory().then(() => {
            toast(t('set.historyCleared'));
            return refresh();
          })
        }
      >
        <div className="t">
          <b>{t('set.clearHistory')}</b>
        </div>
        <ChevronRight size={16} />
      </button>
      <button
        className="set-row"
        onClick={() =>
          void api.clearProxyCache().then(() => {
            toast(t('set.cacheCleared'));
            return refresh();
          })
        }
      >
        <div className="t">
          <b>{t('set.clearCache')}</b>
        </div>
        <ChevronRight size={16} />
      </button>

      <h4>{t('set.about')}</h4>
      <div className="set-row col">
        <div className="t">
          <b>iprotate</b>
          <span>{t('set.version', { v: s.version })}</span>
        </div>
        <p className="fine">Tor by The Tor Project and Guardian Project · hev-socks5-tunnel by heiher</p>
      </div>
    </section>
  );
}
