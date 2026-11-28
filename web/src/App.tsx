import { useEffect, useMemo, useState } from 'react';
import { X, TriangleAlert, CircleCheck, Info, LayoutPanelLeft, FlaskConical, CloudOff } from 'lucide-react';
import { useApp } from './store';
import { api, type Reading } from './api';
import { TopBar, MobileNav } from './components/TopBar';
import { MapView } from './components/MapView';
import { OpsPanel } from './components/OpsPanel';
import { LiveFeed, HealthCard, Dock } from './components/Widgets';
import { StationPage } from './pages/StationPage';
import { AlertsPage } from './pages/AlertsPage';
import { DataPage } from './pages/DataPage';
import { SettingsPage } from './pages/SettingsPage';

/** Last 24 h of readings, shared by the map widgets. */
function use24h() {
  const { station, dataVersion } = useApp();
  const [rows, setRows] = useState<Reading[]>([]);
  useEffect(() => {
    if (!station) return;
    const to = Math.floor(Date.now() / 1000);
    api(`/stations/${station.id}/readings?from=${to - 86400}&to=${to}`).then((r) => setRows(r.rows)).catch(() => {});
  }, [station?.id, dataVersion]);
  return rows;
}

/** Observed change over the last hour in cm/h (not a forecast). */
function observedTrend(rows: Reading[]) {
  const pts = rows.filter((r) => r.water_level != null);
  if (pts.length < 2) return null;
  const last = pts[pts.length - 1];
  let ref = pts[0];
  for (const p of pts) if (last.ts - p.ts >= 3600) ref = p;
  const hours = (last.ts - ref.ts) / 3600;
  if (hours < 0.4 || hours > 1.6) return null;
  return (last.water_level! - ref.water_level!) / hours;
}

export default function App() {
  const { route, config, t, syncError } = useApp();
  const rows = use24h();
  const trend = useMemo(() => observedTrend(rows), [rows]);
  const [opsOpen, setOpsOpenState] = useState(() => localStorage.getItem('tc_ops') === '1');
  const setOpsOpen = (v: boolean) => { localStorage.setItem('tc_ops', v ? '1' : '0'); setOpsOpenState(v); };
  const [sheet, setSheet] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === '[') setOpsOpen(!opsOpen);
      if (e.key.toLowerCase() === 'f' && !e.metaKey && !e.ctrlKey) {
        document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  useEffect(() => { if (config?.app_name) document.title = config.app_name; }, [config?.app_name]);

  const onMap = route === 'map';
  return (
    <div className="app">
      <MapView opsOpen={opsOpen && onMap} trend={trend} />
      <div className="hud">
        <TopBar />
        {onMap && (
          <>
            <OpsPanel open={opsOpen} setOpen={setOpsOpen} rows={rows} trend={trend} mobileSheet={sheet} closeSheet={() => setSheet(false)} />
            <div className="right-rail">
              <LiveFeed />
              <HealthCard />
            </div>
            <Dock opsOpen={opsOpen} trend={trend} />
            {!sheet && (
              <button className="btn glass ops-fab" onClick={() => setSheet(true)}><LayoutPanelLeft /> {t('open_panel')}</button>
            )}
            {(config?.data_source === 'simulator' || syncError) && (
              <div className="sim-badge">
                {syncError
                  ? <span className="pill crit glass" title={syncError}><CloudOff size={12} /> {t('sync_issue')}</span>
                  : <span className="pill info glass"><FlaskConical size={12} /> {t('simulated')}</span>}
              </div>
            )}
          </>
        )}
        {!onMap && (
          <main className="page-wrap glass glass-strong" key={route}>
            {route === 'station' && <StationPage />}
            {route === 'alerts' && <AlertsPage />}
            {route === 'data' && <DataPage />}
            {route === 'settings' && <SettingsPage />}
          </main>
        )}
        <MobileNav />
      </div>
      <Toasts />
      <LoginModal />
    </div>
  );
}

function Toasts() {
  const { toasts, dismissToast, go } = useApp();
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((x) => {
        const I = x.kind === 'ok' ? CircleCheck : x.kind === 'info' ? Info : TriangleAlert;
        return (
          <div key={x.id} className="toast glass glass-strong" onClick={() => go('alerts')} role="status">
            <span className={`q-icon ${x.kind}`}><I /></span>
            <div><b>{x.title}</b>{x.text && <span>{x.text}</span>}</div>
            <button className="icon-btn sm ghost" onClick={(e) => { e.stopPropagation(); dismissToast(x.id); }} aria-label="close"><X /></button>
          </div>
        );
      })}
    </div>
  );
}

function LoginModal() {
  const { showLogin, setShowLogin, login, t } = useApp();
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  if (!showLogin) return null;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    try { await login(pw); setPw(''); } catch { setErr(t('wrong_password')); }
  };
  return (
    <div className="modal-back" onClick={() => setShowLogin(false)}>
      <form className="modal glass glass-strong" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <h2>{t('login')}</h2>
        <p>{t('login_sub')}</p>
        <div className="field">
          <label htmlFor="pw">{t('password')}</label>
          <input id="pw" className="input" type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" />
        </div>
        {err && <span className="err">{err}</span>}
        <div style={{ display: 'flex', gap: '0.5rem', justifyContent: 'flex-end' }}>
          <button type="button" className="btn" onClick={() => setShowLogin(false)}>{t('cancel')}</button>
          <button type="submit" className="btn primary">{t('sign_in')}</button>
        </div>
      </form>
    </div>
  );
}
