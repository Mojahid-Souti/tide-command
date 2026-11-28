import { useEffect, useState } from 'react';
import { Check, TriangleAlert, ShieldCheck, Radio } from 'lucide-react';
import { useApp } from '../store';
import { api, type Alert } from '../api';
import { ALERT_ICON, EVENT_ICON, SEV_CLASS } from '../components/common';
import { fmtAgo, fmtDateTime, fmtDuration, tzOffsetLabel } from '../format';
import type { Key } from '../i18n';

const TYPES = ['high_water', 'critical_water', 'rate_of_rise', 'low_battery', 'station_silent'];

export function AlertsPage() {
  const { t, tz, lang, now, dataVersion, ack, user, events, station } = useApp();
  const [status, setStatus] = useState<'' | 'active' | 'acknowledged' | 'resolved'>('');
  const [type, setType] = useState('');
  const [limit, setLimit] = useState(50);
  const [res, setRes] = useState<{ total: number; items: Alert[] } | null>(null);

  useEffect(() => {
    const q = new URLSearchParams({ limit: String(limit) });
    if (status) q.set('status', status);
    if (type) q.set('type', type);
    api(`/alerts?${q}`).then(setRes).catch(() => {});
  }, [status, type, limit, dataVersion]);

  const unit = (a: Alert) => (a.type === 'low_battery' ? 'V' : a.type === 'station_silent' ? t('minutes_short') : a.type === 'rate_of_rise' ? 'cm/h' : 'cm');

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('alert_log')}</h1>
          <p>{t('alerts_sub')} · {tzOffsetLabel(tz)}</p>
        </div>
        <div className="page-tools">
          <div className="seg">
            {(['', 'active', 'acknowledged', 'resolved'] as const).map((s) => (
              <button key={s} className={status === s ? 'on' : ''} onClick={() => setStatus(s)}>{t((s || 'all') as Key)}</button>
            ))}
          </div>
          <select className="input" style={{ width: 'auto', borderRadius: 999 }} value={type} onChange={(e) => setType(e.target.value)} aria-label={t('type_all')}>
            <option value="">{t('type_all')}</option>
            {TYPES.map((k) => <option key={k} value={k}>{t(k as Key)}</option>)}
          </select>
        </div>
      </div>
      <div className="page-body">
        <div className="grid-2">
          <section className="glass" style={{ overflow: 'hidden' }}>
            {!res ? <div className="empty">{t('loading')}</div> : res.items.length === 0 ? (
              <div className="empty"><ShieldCheck className="ok" />{t('no_active_alerts')}</div>
            ) : res.items.map((a) => {
              const I = ALERT_ICON[a.type] || TriangleAlert;
              const end = a.resolved_at ?? now;
              const sp = a.status === 'active' ? SEV_CLASS[a.severity] : a.status === 'acknowledged' ? 'info' : 'ok';
              return (
                <div className="alert-row" key={a.id}>
                  <span className={`q-icon ${a.status === 'resolved' ? '' : SEV_CLASS[a.severity]}`}><I /></span>
                  <div className="meta">
                    <b style={{ fontWeight: 500, fontSize: '0.92rem', color: 'var(--text)' }}>{t(a.type as Key)}</b>
                    <small><span className={SEV_CLASS[a.severity]}>{t(a.severity as Key)}</span> · #{a.id}{station ? ` · ${station.name}` : ''}</small>
                  </div>
                  <div className="meta hide-xs">
                    <span>{t('value')}: <b className="num">{a.trigger_value ?? '—'} {unit(a)}</b></span>
                    <small>{t('peak')}: {a.peak_value ?? '—'} · {t('threshold')}: {a.threshold ?? '—'}</small>
                  </div>
                  <div className="meta hide-md">
                    <span>{fmtDateTime(a.started_at, tz, lang)}</span>
                    <small>{t('duration')}: {fmtDuration(end - a.started_at, t)}{a.status !== 'resolved' ? ` · ${t('ongoing')}` : ''}</small>
                  </div>
                  <div className="actions">
                    <span className={`pill ${sp}`}>{t(a.status)}</span>
                    {a.status === 'active' && (
                      <button className="btn sm" onClick={() => ack(a.id)} title={user?.role === 'admin' ? '' : t('login')}><Check /> {t('acknowledge')}</button>
                    )}
                  </div>
                </div>
              );
            })}
            {res && res.total > res.items.length && (
              <div style={{ padding: '0.8rem', display: 'flex', justifyContent: 'center' }}>
                <button className="btn sm" onClick={() => setLimit((l) => l + 50)}>{t('view_all')} ({res.total})</button>
              </div>
            )}
          </section>
          <section className="glass feed" style={{ alignSelf: 'start' }}>
            <div className="panel-head"><h3 className="panel-title"><Radio /> {t('events')}</h3></div>
            {events.slice(0, 14).map((e) => {
              const meta = EVENT_ICON[e.type] || EVENT_ICON.settings_changed;
              const I = meta.icon;
              const d = e.details || {};
              return (
                <div className="feed-item" key={e.id}>
                  <span className={`q-icon ${meta.cls}`}><I /></span>
                  <div>
                    <b>{t(('ev_' + e.type) as Key)}{d.type ? `: ${t(d.type)}` : ''}{d.count ? ` · ${d.count} ${t('records')}` : ''}</b>
                    <span>{fmtDateTime(e.ts, tz, lang)}<i>·</i>{fmtAgo(e.ts, now, t, lang)}</span>
                  </div>
                </div>
              );
            })}
          </section>
        </div>
      </div>
    </>
  );
}
