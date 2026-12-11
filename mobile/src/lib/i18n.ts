import { createContext, useContext } from 'react';

export type Lang = 'en' | 'tr';
const KEY = 'iprotate.mobile.lang';

export function detectLang(): Lang {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'en' || saved === 'tr') return saved;
  } catch {
    /* storage can be unavailable; fall through to detection */
  }
  const l = (navigator.languages?.[0] ?? navigator.language ?? 'en').toLowerCase();
  return l.startsWith('tr') ? 'tr' : 'en';
}

export function saveLang(lang: Lang) {
  try {
    localStorage.setItem(KEY, lang);
  } catch {
    /* not critical */
  }
}

const en = {
  'nav.home': 'Home',
  'nav.pool': 'Proxies',
  'nav.apps': 'Apps',
  'nav.activity': 'Activity',

  'hero.off': 'Not protected',
  'hero.offSub': 'Your real IP address is visible.',
  'hero.starting': 'Connecting',
  'hero.on': 'Protected',
  'hero.stage.tor': 'Building a Tor circuit',
  'hero.stage.proxy': 'Checking your proxies',
  'hero.stage.tunnel': 'Raising the tunnel',
  'hero.stage.exit': 'Finding your exit',
  'hero.firstRun': 'The first connection can take up to a minute.',
  'hero.tapStart': 'Tap to connect',
  'hero.tapStop': 'Tap to disconnect',

  'ip.label': 'Exit IP',
  'ip.nextIn': 'New IP in {t}',
  'ip.change': 'New IP',
  'ip.changing': 'Switching…',
  'ip.via': 'via {route}',
  'ip.unknown': 'Looking up…',

  'mode.title': 'Route through',
  'mode.tor': 'Tor',
  'mode.pool': 'My proxies',

  'tile.killswitch': 'Killswitch',
  'tile.interval': 'Rotate every',
  'tile.on': 'On',
  'tile.off': 'Off',

  'traffic.down': 'Down',
  'traffic.up': 'Up',

  'guard.title': 'Make the killswitch unbreakable',
  'guard.body': 'If Android ever stops iprotate, traffic could leave unprotected. Turn on “Always-on VPN” and “Block connections without VPN” for iprotate in system settings.',
  'guard.open': 'Open VPN settings',
  'guard.ok': 'System killswitch is on',

  'interval.title': 'Rotation interval',
  'interval.hint': 'How often a new exit IP is chosen. Tor limits changes to roughly one every ten seconds.',
  'unit.s': '{n}s',
  'unit.m': '{n} min',
  'unit.h': '{n} h',

  'pool.title': 'Proxy pool',
  'pool.count': '{n} proxies',
  'pool.add': 'Add',
  'pool.testAll': 'Test all',
  'pool.testing': 'Testing…',
  'pool.empty': 'No proxies yet',
  'pool.emptyHint': 'Add SOCKS or HTTP proxies and iprotate will rotate through them.',
  'pool.modeNote': 'The pool is used when the route is set to “My proxies”.',
  'pool.useIt': 'Use the pool',
  'pool.addTitle': 'Add proxies',
  'pool.addHint': 'One per line. host:port means SOCKS5 with remote DNS. Also socks5://, socks4://, http:// and https://, with optional user:pass@.',
  'pool.paste': 'Paste',
  'pool.addBtn': 'Add to pool',
  'pool.added': 'Added {n}',
  'pool.rejected': '{n} not valid',
  'pool.untested': 'Not tested',
  'pool.tested': 'Tested {t}',
  'pool.working': 'Working',
  'pool.failed': 'Failed',
  'pool.remove': 'Remove',
  'pool.clear': 'Remove all',
  'pool.cleared': 'Pool cleared',
  'pool.testDone': '{ok} of {n} working',

  'apps.title': 'Apps',
  'apps.split': 'Split tunneling',
  'apps.splitOff': 'Every app goes through iprotate.',
  'apps.mode.include': 'Include',
  'apps.mode.exclude': 'Exclude',
  'apps.mode.includeHint': 'Only the apps you pick are routed. Everything else uses your normal connection.',
  'apps.mode.excludeHint': 'Everything is routed except the apps you pick, which use your normal connection.',
  'apps.search': 'Search apps',
  'apps.selected': '{n} selected',
  'apps.showSystem': 'System apps',
  'apps.loading': 'Reading installed apps…',
  'apps.none': 'No apps match.',
  'apps.includeEmpty': 'Pick at least one app, or nothing will be routed and iprotate will not start.',
  'apps.liveNote': 'Changes apply right away while connected.',
  'apps.only': 'Selected',

  'act.title': 'Activity',
  'act.rotations': 'Rotations',
  'act.countries': 'Countries',
  'act.failures': 'Failures',
  'act.empty': 'Nothing yet',
  'act.emptyHint': 'Every exit change and failure shows up here.',
  'act.copy': 'Copy log',
  'act.copied': 'Log copied',
  'act.clear': 'Clear',
  'act.cleared': 'History cleared',
  'act.rotation': 'New exit',
  'act.failed': 'Rotation failed',
  'act.proxyFailed': 'Proxy failed',
  'act.route.tor': 'Tor',

  'set.title': 'Settings',
  'set.language': 'Language',
  'set.drop': 'Cut connections on rotate',
  'set.dropDesc': 'Forces apps to reconnect over the new IP right away. Downloads in progress will restart.',
  'set.system': 'Android protection',
  'set.alwaysOn': 'Always-on VPN',
  'set.lockdown': 'Block without VPN',
  'set.unknown': 'Shown while connected',
  'set.openSettings': 'Open VPN settings',
  'set.clearCache': 'Forget proxy test results',
  'set.cacheCleared': 'Test results cleared',
  'set.about': 'About',
  'set.version': 'Version {v}',

  'home.ipReal': 'Real IP',
  'home.ipTor': 'Tor IP',
  'home.ipProxy': 'Proxy IP',
  'home.now': 'Not connected',
  'home.connectHint': 'Tap the ring to connect',
  'home.rotOne': '{n} rotation',
  'home.rotMany': '{n} rotations',
  'home.countryOne': '{n} country',
  'home.countryMany': '{n} countries',
  'home.recents': 'Recent exits',
  'home.needProxy': 'Turn on a proxy first',
  'home.route': 'Route: {route}',
  'home.iosNote':
    'iPhone cannot send other apps through a proxy without a paid Apple Developer account. Proxy management and testing work here; the phone-wide VPN does not.',

  'proxies.count': '{n} saved',
  'proxies.edit': 'Edit',
  'proxies.done': 'Done',

  'apps.mode.all': 'All apps',
  'apps.allHint': 'Every app on this phone goes through iprotate.',
  'apps.addApps': 'Add apps',
  'apps.pickTitle': 'Add apps',
  'apps.searchOrPkg': 'Search or type a package name',
  'apps.noMatch': 'No match. Type a full package name, like com.example.app.',
  'apps.noneChosen': 'No apps chosen yet.',
  'apps.remove': 'Remove',

  'set.iosTitle': 'VPN is not available on iPhone',
  'set.iosBody':
    'iOS needs the Network Extension entitlement, which requires a paid Apple Developer account. You can still manage and test your proxy pool here.',
  'set.protection': 'Protection',
  'set.rotation': 'Rotation',
  'set.general': 'General',
  'set.killswitch': 'Killswitch',
  'set.killswitchDesc': 'Block traffic if Tor drops',
  'set.alwaysOnDesc': 'Make the killswitch unbreakable',
  'set.open': 'Open',
  'set.rotateEvery': 'Rotate every',
  'set.rotateDesc': 'How often the exit IP changes',
  'set.clearHistory': 'Clear history',
  'set.historyCleared': 'History cleared',
  'set.vpnWarnTitle': 'Always-on VPN is off',
  'set.vpnWarnBody':
    'If iprotate stops, apps can use your real IP. Turn on “Always-on VPN” and “Block connections without VPN”.',

  'common.close': 'Close',
  'common.cancel': 'Cancel',
  'common.on': 'On',
  'common.off': 'Off',
  'common.never': 'never',
  'ago.now': 'just now',
  'ago.s': '{n}s ago',
  'ago.m': '{n}m ago',
  'ago.h': '{n}h ago',
  'ago.d': '{n}d ago',

  'err.vpn_denied': 'Android needs your permission to create the VPN.',
  'err.vpn_failed': 'Could not create the VPN tunnel.',
  'err.vpn_revoked': 'The VPN was turned off from Android.',
  'err.service_stopped': 'Android stopped the iprotate service.',
  'err.pool_empty': 'The proxy pool is empty. Add a proxy or switch the route to Tor.',
  'err.split_empty': 'Split tunneling is on but no app is selected.',
  'err.tor_timeout': 'Tor took too long to connect. Check your network and try again.',
  'err.tor_lost': 'Tor stopped. Traffic is blocked while it restarts.',
  'err.all_proxies_failed': 'None of your proxies answered.',
  'err.newnym_failed': 'Tor refused to change identity just now.',
  'err.no_exit': 'No exit was available.',
  'err.settings_unavailable': 'Could not open Android settings.',
  'err.vpn_unavailable': 'The VPN needs a paid Apple Developer account on iPhone.',
  'err.generic': 'Something went wrong',
};

export type Key = keyof typeof en;

const tr: Record<Key, string> = {
  'nav.home': 'Ana sayfa',
  'nav.pool': 'Proxy',
  'nav.apps': 'Uygulamalar',
  'nav.activity': 'Etkinlik',

  'hero.off': 'Korunmuyor',
  'hero.offSub': 'Gerçek IP adresin görünüyor.',
  'hero.starting': 'Bağlanıyor',
  'hero.on': 'Korunuyor',
  'hero.stage.tor': 'Tor devresi kuruluyor',
  'hero.stage.proxy': 'Proxy’ler denetleniyor',
  'hero.stage.tunnel': 'Tünel kuruluyor',
  'hero.stage.exit': 'Çıkış bulunuyor',
  'hero.firstRun': 'İlk bağlantı bir dakikaya kadar sürebilir.',
  'hero.tapStart': 'Bağlanmak için dokun',
  'hero.tapStop': 'Kesmek için dokun',

  'ip.label': 'Çıkış IP',
  'ip.nextIn': 'Yeni IP: {t}',
  'ip.change': 'Yeni IP',
  'ip.changing': 'Değişiyor…',
  'ip.via': '{route} üzerinden',
  'ip.unknown': 'Sorgulanıyor…',

  'mode.title': 'Yönlendirme',
  'mode.tor': 'Tor',
  'mode.pool': 'Proxy’lerim',

  'tile.killswitch': 'Kill switch',
  'tile.interval': 'Değişim aralığı',
  'tile.on': 'Açık',
  'tile.off': 'Kapalı',

  'traffic.down': 'İndirme',
  'traffic.up': 'Yükleme',

  'guard.title': 'Kill switch’i kırılmaz yap',
  'guard.body': 'Android iprotate’i durdurursa trafik korumasız çıkabilir. Sistem ayarlarında iprotate için “Her zaman açık VPN” ve “VPN olmadan bağlantıları engelle” seçeneklerini aç.',
  'guard.open': 'VPN ayarlarını aç',
  'guard.ok': 'Sistem kill switch’i açık',

  'interval.title': 'Değişim aralığı',
  'interval.hint': 'Yeni çıkış IP’sinin ne sıklıkla seçileceği. Tor değişimleri yaklaşık on saniyede bir ile sınırlar.',
  'unit.s': '{n} sn',
  'unit.m': '{n} dk',
  'unit.h': '{n} sa',

  'pool.title': 'Proxy havuzu',
  'pool.count': '{n} proxy',
  'pool.add': 'Ekle',
  'pool.testAll': 'Hepsini dene',
  'pool.testing': 'Deneniyor…',
  'pool.empty': 'Henüz proxy yok',
  'pool.emptyHint': 'SOCKS veya HTTP proxy ekle, iprotate aralarında dönsün.',
  'pool.modeNote': 'Havuz, yönlendirme “Proxy’lerim” iken kullanılır.',
  'pool.useIt': 'Havuzu kullan',
  'pool.addTitle': 'Proxy ekle',
  'pool.addHint': 'Satır başına bir tane. host:port uzak DNS’li SOCKS5 demektir. socks5://, socks4://, http:// ve https:// de olur; user:pass@ isteğe bağlı.',
  'pool.paste': 'Yapıştır',
  'pool.addBtn': 'Havuza ekle',
  'pool.added': '{n} eklendi',
  'pool.rejected': '{n} geçersiz',
  'pool.untested': 'Denenmedi',
  'pool.tested': 'Denendi: {t}',
  'pool.working': 'Çalışıyor',
  'pool.failed': 'Başarısız',
  'pool.remove': 'Kaldır',
  'pool.clear': 'Hepsini kaldır',
  'pool.cleared': 'Havuz temizlendi',
  'pool.testDone': '{n} proxy’den {ok} tanesi çalışıyor',

  'apps.title': 'Uygulamalar',
  'apps.split': 'Bölünmüş tünel',
  'apps.splitOff': 'Tüm uygulamalar iprotate üzerinden gider.',
  'apps.mode.include': 'Dahil et',
  'apps.mode.exclude': 'Hariç tut',
  'apps.mode.includeHint': 'Yalnızca seçtiğin uygulamalar yönlendirilir. Diğerleri normal bağlantını kullanır.',
  'apps.mode.excludeHint': 'Seçtiğin uygulamalar hariç her şey yönlendirilir; onlar normal bağlantını kullanır.',
  'apps.search': 'Uygulama ara',
  'apps.selected': '{n} seçili',
  'apps.showSystem': 'Sistem uygulamaları',
  'apps.loading': 'Yüklü uygulamalar okunuyor…',
  'apps.none': 'Eşleşen uygulama yok.',
  'apps.includeEmpty': 'En az bir uygulama seç; yoksa hiçbir şey yönlendirilmez ve iprotate başlamaz.',
  'apps.liveNote': 'Bağlıyken değişiklikler hemen uygulanır.',
  'apps.only': 'Seçilenler',

  'act.title': 'Etkinlik',
  'act.rotations': 'Değişim',
  'act.countries': 'Ülke',
  'act.failures': 'Hata',
  'act.empty': 'Henüz bir şey yok',
  'act.emptyHint': 'Her çıkış değişimi ve hata burada görünür.',
  'act.copy': 'Günlüğü kopyala',
  'act.copied': 'Günlük kopyalandı',
  'act.clear': 'Temizle',
  'act.cleared': 'Geçmiş temizlendi',
  'act.rotation': 'Yeni çıkış',
  'act.failed': 'Değişim başarısız',
  'act.proxyFailed': 'Proxy başarısız',
  'act.route.tor': 'Tor',

  'set.title': 'Ayarlar',
  'set.language': 'Dil',
  'set.drop': 'Değişimde bağlantıları kes',
  'set.dropDesc': 'Uygulamaları yeni IP ile hemen yeniden bağlanmaya zorlar. Süren indirmeler yeniden başlar.',
  'set.system': 'Android koruması',
  'set.alwaysOn': 'Her zaman açık VPN',
  'set.lockdown': 'VPN olmadan engelle',
  'set.unknown': 'Bağlıyken gösterilir',
  'set.openSettings': 'VPN ayarlarını aç',
  'set.clearCache': 'Proxy sonuçlarını unut',
  'set.cacheCleared': 'Sonuçlar temizlendi',
  'set.about': 'Hakkında',
  'set.version': 'Sürüm {v}',

  'home.ipReal': 'Gerçek IP',
  'home.ipTor': 'Tor IP',
  'home.ipProxy': 'Proxy IP',
  'home.now': 'Bağlı değil',
  'home.connectHint': 'Bağlanmak için halkaya dokun',
  'home.rotOne': '{n} değişim',
  'home.rotMany': '{n} değişim',
  'home.countryOne': '{n} ülke',
  'home.countryMany': '{n} ülke',
  'home.recents': 'Son çıkışlar',
  'home.needProxy': 'Önce bir proxy aç',
  'home.route': 'Yönlendirme: {route}',
  'home.iosNote':
    'iPhone, ücretli Apple Developer hesabı olmadan diğer uygulamaları proxy üzerinden gönderemez. Proxy yönetimi ve testi burada çalışır; telefon geneli VPN çalışmaz.',

  'proxies.count': '{n} kayıtlı',
  'proxies.edit': 'Düzenle',
  'proxies.done': 'Bitti',

  'apps.mode.all': 'Tüm uygulamalar',
  'apps.allHint': 'Bu telefondaki her uygulama iprotate üzerinden gider.',
  'apps.addApps': 'Uygulama ekle',
  'apps.pickTitle': 'Uygulama ekle',
  'apps.searchOrPkg': 'Ara ya da paket adı yaz',
  'apps.noMatch': 'Eşleşme yok. com.example.app gibi tam bir paket adı yaz.',
  'apps.noneChosen': 'Henüz uygulama seçilmedi.',
  'apps.remove': 'Kaldır',

  'set.iosTitle': 'VPN iPhone’da kullanılamıyor',
  'set.iosBody':
    'iOS, ücretli Apple Developer hesabı gereken Network Extension yetkisini ister. Proxy havuzunu burada yönetmeye ve test etmeye devam edebilirsin.',
  'set.protection': 'Koruma',
  'set.rotation': 'Değişim',
  'set.general': 'Genel',
  'set.killswitch': 'Kill switch',
  'set.killswitchDesc': 'Tor düşerse trafiği engelle',
  'set.alwaysOnDesc': 'Kill switch’i kırılmaz yap',
  'set.open': 'Aç',
  'set.rotateEvery': 'Değişim aralığı',
  'set.rotateDesc': 'Çıkış IP’sinin ne sıklıkla değişeceği',
  'set.clearHistory': 'Geçmişi temizle',
  'set.historyCleared': 'Geçmiş temizlendi',
  'set.vpnWarnTitle': 'Her zaman açık VPN kapalı',
  'set.vpnWarnBody':
    'iprotate durursa uygulamalar gerçek IP’ni kullanabilir. “Her zaman açık VPN” ve “VPN olmadan bağlantıları engelle” seçeneklerini aç.',

  'common.close': 'Kapat',
  'common.cancel': 'Vazgeç',
  'common.on': 'Açık',
  'common.off': 'Kapalı',
  'common.never': 'hiç',
  'ago.now': 'az önce',
  'ago.s': '{n} sn önce',
  'ago.m': '{n} dk önce',
  'ago.h': '{n} sa önce',
  'ago.d': '{n} gün önce',

  'err.vpn_denied': 'VPN oluşturmak için Android’in iznine ihtiyaç var.',
  'err.vpn_failed': 'VPN tüneli oluşturulamadı.',
  'err.vpn_revoked': 'VPN Android’den kapatıldı.',
  'err.service_stopped': 'Android iprotate hizmetini durdurdu.',
  'err.pool_empty': 'Proxy havuzu boş. Proxy ekle ya da yönlendirmeyi Tor yap.',
  'err.split_empty': 'Bölünmüş tünel açık ama hiç uygulama seçili değil.',
  'err.tor_timeout': 'Tor bağlanmakta çok gecikti. Ağını kontrol edip tekrar dene.',
  'err.tor_lost': 'Tor durdu. Yeniden başlayana kadar trafik engelleniyor.',
  'err.all_proxies_failed': 'Hiçbir proxy yanıt vermedi.',
  'err.newnym_failed': 'Tor şu an kimlik değiştirmeyi reddetti.',
  'err.no_exit': 'Kullanılabilir çıkış yok.',
  'err.settings_unavailable': 'Android ayarları açılamadı.',
  'err.vpn_unavailable': 'iPhone’da VPN için ücretli Apple Developer hesabı gerekiyor.',
  'err.generic': 'Bir şeyler ters gitti',
};

const dicts: Record<Lang, Record<Key, string>> = { en, tr };

export type T = (key: Key, vars?: Record<string, string | number>) => string;

export function makeT(lang: Lang): T {
  const d = dicts[lang];
  return (key, vars) => {
    let s = d[key] ?? en[key] ?? key;
    if (vars) for (const k of Object.keys(vars)) s = s.replace(`{${k}}`, String(vars[k]));
    return s;
  };
}

export interface I18n {
  lang: Lang;
  setLang(l: Lang): void;
  t: T;
}

export const I18nContext = createContext<I18n>({ lang: 'en', setLang: () => {}, t: makeT('en') });
export const useI18n = () => useContext(I18nContext);

/** Turns an engine error code into a sentence; unknown text is shown as is. */
export function errorText(t: T, code: string | null | undefined): string {
  if (!code) return '';
  const key = `err.${code}` as Key;
  return key in en ? t(key) : code;
}
