import { useState } from 'react';
import { Sparkles, X, Radio, HeartPulse, BatteryMedium, Signal, ScanLine, Clock, Gauge, ArrowRight, Database } from 'lucide-react';
import { useApp } from '../store';
import { EVENT_ICON } from './common';
import { fmtAgo, fmtDuration, fmtNum, fmtTime } from '../format';
import type { Key } from '../i18n';

function eventText(e: any, t: (k: Key) => string) {
  const d = e.details || {};
  if (e.type === 'alert_opened' || e.type === 'alert_resolved') return `${t(('ev_' + e.type) as Key)}: ${t(d.type)}`;
  if (e.type === 'backfill_received') return `${t('ev_backfill_received')} · ${d.count} ${t('records')}`;
  if (e.type === 'initial_sync') return `${t('ev_initial_sync')} · ${d.records ?? ''} ${t('records')}`;
  return t(('ev_' + e.type) as Key) || e.type;
}

export function LiveFeed() {
  const { t, events, now, lang, station } = useApp();
  const [hidden, setHidden] = useState(false);
  if (hidden) {
    return (
      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button className="btn glass" onClick={() => setHidden(false)}><Radio /> {t('live_feed')}</button>
      </div>
    );
  }
  const items = events.filter((e) => e.type !== 'settings_changed').slice(0, 4);
  return (
    <section className="glass feed">
      <div className="panel-head">
        <h3 className="panel-title"><Sparkles /> {t('live_feed')}</h3>
        <button className="icon-btn sm ghost" onClick={() => setHidden(true)} aria-label={t('close')}><X /></button>
      </div>
      {items.length === 0 && <div className="q-empty">{t('no_data')}</div>}
      {items.map((e) => {
        const meta = EVENT_ICON[e.type] || EVENT_ICON.settings_changed;
        const I = meta.icon;
        return (
          <div className="feed-item" key={e.id}>
            <span className={`q-icon ${meta.cls}`}><I /></span>
            <div>
              <b>{eventText(e, t)}</b>
              <span>{fmtAgo(e.ts, now, t, lang)}{station && <><i>·</i>{station.name}</>}</span>
            </div>
          </div>
        );
      })}
    </section>
  );
}

export function HealthCard() {
  const { t, station, health, now } = useApp();
  const L = station?.latest;
  const th = station?.thresholds;
  // Battery bar scaled between 11 V and 13.5 V (typical 12 V system); purely visual
  const batPct = L?.battery != null ? Math.max(0, Math.min(100, ((L.battery - 11) / 2.5) * 100)) : 0;
  const batMark = th?.low_battery_v != null ? Math.max(0, Math.min(100, ((th.low_battery_v - 11) / 2.5) * 100)) : null;
  const sigPct = L?.signal != null ? (L.signal < 0 ? Math.max(0, Math.min(100, ((L.signal + 113) / 62) * 100)) : Math.min(100, (L.signal / 31) * 100)) : 0;
  const valPct = health?.avg_valid_samples != null ? health.avg_valid_samples * 10 : 0;
  const comp = health?.completeness ?? 0;
  const cls = (p: number, warn: number, crit: number) => (p < crit ? 'crit' : p < warn ? 'warn' : '');
  return (
    <section className="glass health-card">
      <div className="panel-head">
        <h3 className="panel-title"><HeartPulse /> {t('station_health')}</h3>
        <a href="#/station" className="panel-sub" style={{ textDecoration: 'none' }}>{t('details')} <ArrowRight size={11} className="flip" /></a>
      </div>
      <div className="health-row">
        <span className="lbl"><Database /> {t('completeness')}</span><span className="val num">{fmtNum(comp)}%</span>
        <div className="bar"><i className={cls(comp, 95, 80)} style={{ width: `${comp}%` }} /><span className="mark" style={{ insetInlineStart: '95%' }} /></div>
      </div>
      <div className="health-row">
        <span className="lbl"><BatteryMedium /> {t('battery')}</span><span className="val num">{fmtNum(L?.battery, 2)} V</span>
        <div className="bar"><i className={th?.low_battery_v != null && L?.battery != null && L.battery < th.low_battery_v ? 'crit' : ''} style={{ width: `${batPct}%` }} />{batMark != null && <span className="mark" style={{ insetInlineStart: `${batMark}%` }} />}</div>
      </div>
      <div className="health-row">
        <span className="lbl"><Signal /> {t('signal')}</span><span className="val num">{fmtNum(L?.signal, 0)} <span className="dim">{station?.field_map?.signal?.unit}</span></span>
        <div className="bar"><i className={cls(sigPct, 40, 20)} style={{ width: `${sigPct}%` }} /></div>
      </div>
      <div className="health-row">
        <span className="lbl"><ScanLine /> {t('avg_valid')}</span><span className="val num">{fmtNum(health?.avg_valid_samples)}/10</span>
        <div className="bar"><i className={cls(valPct, 80, 60)} style={{ width: `${valPct}%` }} /></div>
      </div>
      <div className="health-row">
        <span className="lbl"><Clock /> {t('time_since')}</span>
        <span className="val num">{health?.last_ts ? fmtDuration(now - health.last_ts, t) : '—'}</span>
      </div>
    </section>
  );
}

export function Dock({ opsOpen, trend }: { opsOpen: boolean; trend: number | null }) {
  const { t, health, station, tz, lang } = useApp();
  const [hover, setHover] = useState<number | null>(null);
  const slots = health?.slots || [];
  const ok = slots.filter((s) => s.s === 'ok').length;
  const late = slots.filter((s) => s.s === 'late').length;
  const missing = slots.filter((s) => s.s === 'missing').length;
  const hv = hover != null ? slots[hover] : null;

  const w = health?.water_24h;
  const cur = station?.latest?.water_level;
  const thr = station?.thresholds?.high_water_cm;
  const lo = Math.min(w?.min ?? 0, cur ?? Infinity) - 10;
  const hi = Math.max(w?.max ?? 1, cur ?? -Infinity, thr ?? -Infinity) + 10;
  const pct = (v: number) => ((v - lo) / (hi - lo)) * 100;
  const trendLabel = trend == null ? '—' : trend > 1 ? t('rising') : trend < -1 ? t('falling') : t('steady');

  return (
    <div className={`dock ${opsOpen ? 'ops-open' : ''}`}>
      <section className="glass">
        <div className="dock-head">
          <h3 className="panel-title"><Gauge /> {t('coverage')}</h3>
          <a href="#/station">{t('details')} <ArrowRight className="flip" /></a>
        </div>
        <div className="cov-top">
          <b className="num">
            {hv ? `${fmtTime(hv.ts, tz, lang)} · ${hv.v != null ? fmtNum(hv.v) + ' cm' : t(hv.s as Key)}` : `${health?.received ?? '—'} / ${health?.expected ?? 144}`}
          </b>
          <div className="legend">
            <span><i style={{ background: 'var(--accent)' }} />{t('received')}</span>
            <span><i style={{ background: 'var(--amber)' }} />{t('late')}</span>
            <span><i style={{ background: 'var(--red)' }} />{t('missing')}</span>
          </div>
        </div>
        <div className="ticks" onMouseLeave={() => setHover(null)}>
          {slots.map((s, i) => <i key={s.ts} className={s.s === 'ok' ? '' : s.s} onMouseEnter={() => setHover(i)} />)}
          {!slots.length && <div className="skeleton" style={{ flex: 1 }} />}
        </div>
        <div className="ticks-foot">
          <span className="seg-stat"><b className="num">{ok}</b> {t('received')}</span>
          <span className="seg-stat late"><b className="num">{late}</b> {t('late')}</span>
          <span className="seg-stat missing"><b className="num">{missing}</b> {t('missing')}</span>
          <span className="hide-sm"><b className="num">{fmtNum(health?.completeness)}%</b> · {t('target')} {health?.target ?? 95}%</span>
        </div>
      </section>
      <section className="glass gauge-card">
        <div className="dock-head">
          <h3 className="panel-title"><Gauge /> {t('level_range')}</h3>
          <span className="pill">{trendLabel}{trend != null && <span className="num dim">{trend > 0 ? '+' : ''}{fmtNum(trend)} cm/h</span>}</span>
        </div>
        <div className="gauge-labels">
          <span><i className="lg" style={{ background: 'linear-gradient(90deg,#f0dc72,var(--accent),#49c08a)' }} />{t('observed')} 24 h</span>
          {thr != null && <span className="crit"><i className="lg" style={{ background: 'var(--red)', width: '2px' }} />{t('threshold')} {thr} cm</span>}
        </div>
        <div className="gauge">
          {w?.min != null && w?.max != null && (
            <span className="fill" style={{ insetInlineStart: `${pct(w.min)}%`, width: `${pct(w.max) - pct(w.min)}%` }} />
          )}
          {thr != null && <span className="thr" style={{ insetInlineStart: `${pct(thr)}%` }} />}
          {cur != null && <span className="now" style={{ insetInlineStart: `${pct(cur)}%` }} />}
        </div>
        <div className="gauge-foot">
          <span>min <b className="num">{fmtNum(w?.min, 0)}</b> cm</span>
          <span>{t('current')} <b className="num">{fmtNum(cur)}</b> cm</span>
          <span>max <b className="num">{fmtNum(w?.max, 0)}</b> cm</span>
        </div>
      </section>
    </div>
  );
}
