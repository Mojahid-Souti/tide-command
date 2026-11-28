import { Map, Activity, Bell, Table2, Settings, LogIn, LogOut, Maximize2 } from 'lucide-react';
import { useApp, type Route } from '../store';
import { fmtAgo, fmtTime, tzCity, tzOffsetLabel } from '../format';
import type { Key } from '../i18n';

export const NAV: { r: Route; k: Key; icon: any }[] = [
  { r: 'map', k: 'nav_map', icon: Map },
  { r: 'station', k: 'nav_station', icon: Activity },
  { r: 'alerts', k: 'nav_alerts', icon: Bell },
  { r: 'data', k: 'nav_data', icon: Table2 },
  { r: 'settings', k: 'nav_settings', icon: Settings },
];

export function TopBar() {
  const { config, t, route, station, now, tz, lang, setLang, openAlerts, user, setShowLogin, logout, go } = useApp();
  const status = station?.status || 'unknown';
  const cls = status === 'online' ? 'ok' : status === 'warning' ? 'warn' : status === 'offline' ? 'crit' : 'dim';
  const activeCount = openAlerts.filter((a) => a.status === 'active').length;

  return (
    <header className="topbar glass">
      <div className="wordmark">
        <b>{config?.app_name || 'Tide Command'}</b>
        <span>{t('subtitle')}</span>
      </div>
      <nav className="nav" aria-label="Main">
        {NAV.map(({ r, k, icon: I }) => (
          <a key={r} href={`#/${r}`} className={route === r ? 'on' : ''} title={t(k)}>
            <I /><span>{t(k)}</span>
          </a>
        ))}
      </nav>
      <div className="spacer" />
      <div className="topbar-right">
        <div className="live-chip" title={t('last_seen')}>
          <span className={`dot ${status !== 'offline' ? 'live' : ''} ${cls}`} />
          <span className={`lbl ${cls}`}>{status === 'online' || status === 'warning' ? t('live') : t(status as Key)}</span>
          <span className="ago">{station?.last_seen ? fmtAgo(station.last_seen, now, t, lang) : ''}</span>
        </div>
        <div className="clock" title={tz}>
          <b className="num">{fmtTime(now, tz, lang, true)}</b>
          <span>{tzCity(tz)} · {tzOffsetLabel(tz)}</span>
        </div>
        <button className="icon-btn lang-btn" onClick={() => setLang(lang === 'en' ? 'ar' : 'en')} title={t('language')} aria-label={t('language')}>
          {lang === 'en' ? 'ع' : 'EN'}
        </button>
        <button className="icon-btn hide-sm" onClick={() => go('alerts')} title={t('notifications')} aria-label={t('notifications')}>
          <Bell />
          {activeCount > 0 && <span className="badge">{activeCount}</span>}
        </button>
        <button className="icon-btn hide-sm" title={t('fullscreen')} aria-label={t('fullscreen')}
          onClick={() => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.())}>
          <Maximize2 />
        </button>
        {user ? (
          <button className="avatar" onClick={logout} title={t('sign_out')} aria-label={t('sign_out')}>
            {user.role === 'admin' ? 'AD' : <LogOut />}
          </button>
        ) : (
          <button className="avatar" onClick={() => setShowLogin(true)} title={t('login')} aria-label={t('login')}><LogIn /></button>
        )}
      </div>
    </header>
  );
}

export function MobileNav() {
  const { t, route, openAlerts } = useApp();
  const n = openAlerts.filter((a) => a.status === 'active').length;
  return (
    <nav className="mobile-nav glass">
      {NAV.map(({ r, k, icon: I }) => (
        <a key={r} href={`#/${r}`} className={route === r ? 'on' : ''}>
          <I />{t(k)}
          {r === 'alerts' && n > 0 && <span className="badge">{n}</span>}
        </a>
      ))}
    </nav>
  );
}
