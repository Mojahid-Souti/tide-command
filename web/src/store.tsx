import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, getToken, setToken, type Alert, type AppConfig, type EventItem, type Health, type Station } from './api';
import { dict, type Key, type Lang } from './i18n';
import { applyAccent, DEFAULT_ACCENT } from './theme';

export type Route = 'map' | 'station' | 'alerts' | 'data' | 'settings';
export type Toast = { id: number; kind: 'crit' | 'warn' | 'ok' | 'info'; title: string; text: string };

type Ctx = {
  config: AppConfig | null;
  lang: Lang; setLang: (l: Lang) => void; t: (k: Key) => string;
  tz: string;
  now: number;
  route: Route; go: (r: Route) => void;
  user: { role: string } | null; login: (pw: string) => Promise<void>; logout: () => void;
  showLogin: boolean; setShowLogin: (v: boolean) => void;
  stations: Station[]; station: Station | null;
  health: Health | null;
  openAlerts: Alert[];
  events: EventItem[];
  syncError: string | null;
  dataVersion: number;
  refresh: () => void;
  reloadConfig: () => Promise<void>;
  ack: (id: number) => Promise<void>;
  toasts: Toast[]; dismissToast: (id: number) => void;
};

const C = createContext<Ctx>(null as any);
export const useApp = () => useContext(C);

const readRoute = (): Route => {
  const r = location.hash.replace(/^#\/?/, '').split('?')[0] as Route;
  return ['map', 'station', 'alerts', 'data', 'settings'].includes(r) ? r : 'map';
};

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [lang, setLangState] = useState<Lang>((localStorage.getItem('tc_lang') as Lang) || 'en');
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const [route, setRoute] = useState<Route>(readRoute);
  const [user, setUser] = useState<{ role: string } | null>(null);
  const [showLogin, setShowLogin] = useState(false);
  const [stations, setStations] = useState<Station[]>([]);
  const [health, setHealth] = useState<Health | null>(null);
  const [openAlerts, setOpenAlerts] = useState<Alert[]>([]);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [dataVersion, setDataVersion] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);

  const t = useCallback((k: Key) => dict[lang][k] ?? dict.en[k] ?? k, [lang]);
  const setLang = (l: Lang) => { localStorage.setItem('tc_lang', l); setLangState(l); };

  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    const onHash = () => setRoute(readRoute());
    window.addEventListener('hashchange', onHash);
    const i = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => { window.removeEventListener('hashchange', onHash); clearInterval(i); };
  }, []);

  const go = (r: Route) => { location.hash = `/${r}`; };

  const station = stations[0] || null;

  const refresh = useCallback(async () => {
    try {
      const st = await api<Station[]>('/stations');
      setStations(st);
      const id = st[0]?.id;
      const [h, al, ev, status] = await Promise.all([
        id ? api<Health>(`/stations/${id}/health`) : Promise.resolve(null),
        api<{ items: Alert[] }>('/alerts?status=open&limit=100'),
        api<EventItem[]>('/events?limit=40'),
        api<any>('/status'),
      ]);
      setHealth(h);
      setOpenAlerts(al.items);
      setEvents(ev);
      const sync = Object.values(status.sync || {})[0] as any;
      setSyncError(sync && sync.failures > 0 ? sync.last_error?.message : null);
      setDataVersion((v) => v + 1);
    } catch (e: any) {
      if (e.status === 401) setShowLogin(true);
    }
  }, []);

  const pushToast = useCallback((tst: Omit<Toast, 'id'>) => {
    const id = ++toastId.current;
    setToasts((ts) => [...ts.slice(-3), { ...tst, id }]);
    setTimeout(() => setToasts((ts) => ts.filter((x) => x.id !== id)), 8000);
  }, []);
  const dismissToast = (id: number) => setToasts((ts) => ts.filter((x) => x.id !== id));

  const reloadConfig = useCallback(() => api<AppConfig>('/config').then(setConfig).catch(() => {}), []);

  // Accent color: one admin setting, applied live to every open screen
  useEffect(() => { applyAccent(config?.theme_accent || DEFAULT_ACCENT); }, [config?.theme_accent]);

  // Bootstrap
  useEffect(() => {
    reloadConfig();
    if (getToken()) api<{ user: any }>('/auth/me').then((r) => { setUser(r.user); if (!r.user) setToken(''); }).catch(() => {});
    refresh();
  }, [refresh]);

  // Live updates over SSE, with a periodic refresh as a safety net
  const langRef = useRef(lang);
  langRef.current = lang;
  useEffect(() => {
    let es: EventSource | null = null;
    let debounce: any;
    const soon = () => { clearTimeout(debounce); debounce = setTimeout(refresh, 400); };
    const connect = () => {
      const tk = getToken();
      es = new EventSource(`/api/stream${tk ? `?token=${encodeURIComponent(tk)}` : ''}`);
      ['readings', 'event', 'status', 'settings', 'simulator'].forEach((e) => es!.addEventListener(e, soon));
      es.addEventListener('settings', () => { reloadConfig(); });
      es.addEventListener('alert', (msg: MessageEvent) => {
        soon();
        try {
          const { action, alert } = JSON.parse(msg.data);
          const d = dict[langRef.current];
          const name = (d as any)[alert.type] || alert.type;
          if (action === 'opened') {
            pushToast({ kind: alert.severity === 'critical' ? 'crit' : 'warn', title: `${d.new_alert}: ${name}`, text: alert.trigger_value != null ? `${d.value}: ${alert.trigger_value}` : '' });
          } else if (action === 'resolved') {
            pushToast({ kind: 'ok', title: d.alert_resolved_toast, text: name });
          }
        } catch { /* ignore */ }
      });
    };
    connect();
    const poll = setInterval(refresh, 60000);
    return () => { es?.close(); clearInterval(poll); clearTimeout(debounce); };
  }, [refresh, pushToast, user, reloadConfig]);

  const login = async (pw: string) => {
    const r = await api<{ token: string; role: string }>('/auth/login', { method: 'POST', body: JSON.stringify({ password: pw }) });
    setToken(r.token);
    setUser({ role: r.role });
    setShowLogin(false);
    refresh();
  };
  const logout = () => { setToken(''); setUser(null); if (route === 'settings') go('map'); };

  const ack = async (id: number) => {
    if (user?.role !== 'admin') { setShowLogin(true); return; }
    await api(`/alerts/${id}/ack`, { method: 'POST' });
    refresh();
  };

  const value = useMemo<Ctx>(() => ({
    config, lang, setLang, t, tz: config?.display_timezone || 'Asia/Muscat', now, route, go, user, login, logout,
    showLogin, setShowLogin, stations, station, health, openAlerts, events, syncError, dataVersion, refresh, reloadConfig, ack,
    toasts, dismissToast,
  }), [config, lang, t, now, route, user, showLogin, stations, station, health, openAlerts, events, syncError, dataVersion, refresh, reloadConfig, toasts]);

  return <C.Provider value={value}>{children}</C.Provider>;
}
