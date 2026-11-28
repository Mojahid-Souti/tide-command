import { useMemo, useState } from 'react';
import {
  PanelLeftClose, PanelLeftOpen, Waves, Database, TriangleAlert, ArrowRight, ArrowUpRight, ArrowDownRight,
  ShieldCheck, Activity, Bell, X,
} from 'lucide-react';
import { useApp } from '../store';
import type { Reading } from '../api';
import { ALERT_GROUP, ALERT_ICON, DotMatrix, METRIC_DIGITS, METRIC_ICON, METRIC_KEY, SEV_CLASS, SEV_RANK } from './common';
import { Chart, lineOption, seriesData } from './Chart';
import { fmtAgo, fmtNum } from '../format';
import { useAccent } from '../theme';

type Props = { open: boolean; setOpen: (v: boolean) => void; rows: Reading[]; trend: number | null; mobileSheet: boolean; closeSheet: () => void };

export function OpsPanel({ open, setOpen, rows, trend, mobileSheet, closeSheet }: Props) {
  const { t, station, health, openAlerts, now, lang, tz, config } = useApp();
  const [tab, setTab] = useState<'all' | 'water' | 'power' | 'link'>('all');
  const L = station?.latest;
  const th = station?.thresholds;
  const step = (config?.expected_interval_min || 10) * 60;
  const accent = useAccent();

  const queue = useMemo(() => openAlerts
    .filter((a) => tab === 'all' || ALERT_GROUP[a.type] === tab)
    .sort((a, b) => SEV_RANK[a.severity] - SEV_RANK[b.severity] || b.started_at - a.started_at), [openAlerts, tab]);
  const acked = openAlerts.filter((a) => a.status === 'acknowledged').length;

  const levels = rows.map((r) => r.water_level);
  const coverage = (health?.slots || []).map((s) => (s.s === 'ok' || s.s === 'late' ? 1 : s.s === 'missing' ? 0 : null));

  const chartOpt = useMemo(() => {
    if (!rows.length) return null;
    return lineOption({
      series: [{ name: t('water_level'), data: seriesData(rows, 'water_level', step), color: accent, area: true, unit: 'cm' }],
      tz, lang, spanSec: 86400, compact: true,
      thresholds: th?.high_water_cm != null ? [{ value: th.high_water_cm, label: `${th.high_water_cm}`, color: '#ff6450' }] : [],
      max: th?.high_water_cm != null ? Math.ceil(Math.max(th.high_water_cm + 8, ...levels.filter((v) => v != null) as number[]) / 10) * 10 : undefined,
      min: levels.some((v) => v != null) ? Math.floor((Math.min(...levels.filter((v) => v != null) as number[]) - 5) / 10) * 10 : undefined,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, th?.high_water_cm, tz, lang, accent]);

  const isOpen = open || mobileSheet;
  const activeCount = openAlerts.filter((a) => a.status === 'active').length;

  if (!isOpen) {
    return (
      <aside className="ops glass collapsed" aria-label={t('ops_overview')}>
        <div className="ops-head">
          <button className="icon-btn" onClick={() => setOpen(true)} title={t('expand')} aria-label={t('expand')}>
            <PanelLeftOpen className="flip" />
          </button>
        </div>
        <div className="rail">
          <button className="icon-btn ghost" onClick={() => setOpen(true)} title={t('water_level')}><Waves /></button>
          <div className="rail-stat"><b className="num">{fmtNum(L?.water_level, 0)}</b>cm</div>
          <span className="sep" />
          <button className="icon-btn ghost" onClick={() => setOpen(true)} title={t('alert_queue')}>
            <Bell />{activeCount > 0 && <span className="badge">{activeCount}</span>}
          </button>
          <span className="sep" />
          <button className="icon-btn ghost" onClick={() => setOpen(true)} title={t('completeness')}><Database /></button>
          <div className="rail-stat"><b className="num">{health ? Math.round(health.completeness) : '—'}</b>%</div>
          <span className="rail-vert">{t('ops_overview')}</span>
        </div>
      </aside>
    );
  }

  const TrendIcon = trend != null && trend < 0 ? ArrowDownRight : ArrowUpRight;
  const sensors = ['air_temp', 'air_pressure', 'humidity', 'battery', 'signal', 'valid_samples'] as const;
  const units: Record<string, string> = { air_temp: '°C', air_pressure: 'hPa', humidity: '%', battery: 'V', signal: station?.field_map?.signal?.unit || '', valid_samples: '/10' };

  return (
    <aside className={`ops glass ${mobileSheet ? 'sheet-open' : ''}`} aria-label={t('ops_overview')}>
      <div className="ops-head">
        <h2>{t('ops_overview')}</h2>
        {mobileSheet ? (
          <button className="icon-btn ghost" onClick={closeSheet} aria-label={t('close')}><X /></button>
        ) : (
          <button className="icon-btn ghost" onClick={() => setOpen(false)} title={t('collapse')} aria-label={t('collapse')}>
            <PanelLeftClose className="flip" />
          </button>
        )}
      </div>
      <div className="ops-scroll">
        <div className="kpis">
          <div className="kpi card">
            <div className="kpi-top"><span><Waves /> {t('water_level')}</span></div>
            <div className="kpi-body">
              <div className="kpi-val num">
                {fmtNum(L?.water_level, 0)}<small>cm</small>
              </div>
              <DotMatrix values={levels} cols={14} rows={6} />
            </div>
            <div className="kpi-foot">
              {trend != null ? (
                <span className="muted"><TrendIcon size={11} style={{ verticalAlign: '-1px' }} /> {trend > 0 ? '+' : ''}{fmtNum(trend)} cm/h </span>
              ) : '—'} <span className="dim">{t('vs_1h')}</span>
            </div>
          </div>
          <div className="kpi card">
            <div className="kpi-top"><span><Database /> {t('completeness')}</span></div>
            <div className="kpi-body">
              <div className="kpi-val num">{health ? Math.round(health.completeness) : '—'}<small>%</small></div>
              <DotMatrix values={coverage} cols={14} rows={6} min={0} max={1} amber={!!health && health.completeness < health.target} />
            </div>
            <div className="kpi-foot"><span className="num">{health?.received ?? '—'}/{health?.expected ?? 144}</span> {t('of_expected')}</div>
          </div>
        </div>

        <section className="queue card">
          <div className="panel-head">
            <h3 className="panel-title"><TriangleAlert /> {t('alert_queue')}</h3>
            <span className="panel-sub">{t('sorted_severity')}</span>
          </div>
          <div className="seg wide">
            {(['all', 'water', 'power', 'link'] as const).map((k) => (
              <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t(k)}</button>
            ))}
          </div>
          {queue.length === 0 ? (
            <div className="q-empty"><ShieldCheck />{t('no_active_alerts')}</div>
          ) : queue.slice(0, 4).map((a) => {
            const I = ALERT_ICON[a.type] || TriangleAlert;
            return (
              <a key={a.id} className="q-item" href="#/alerts" style={{ textDecoration: 'none' }}>
                <span className={`q-icon ${SEV_CLASS[a.severity]}`}><I /></span>
                <span className="q-main">
                  <b>{t(a.type as any)}</b>
                  <span>{t(a.status as any)} · {fmtAgo(a.started_at, now, t, lang)}</span>
                </span>
                <span className="q-val">
                  <span className={`num ${SEV_CLASS[a.severity]}`}><span className="dot" style={{ display: 'inline-block', width: '0.4rem', height: '0.4rem', marginInlineEnd: '0.35rem', verticalAlign: 'middle' }} />{a.last_value ?? a.trigger_value ?? '—'}</span>
                  <small>{a.threshold != null ? `${t('threshold')} ${a.threshold}` : ''}</small>
                </span>
              </a>
            );
          })}
          <div className="q-foot">
            <span>{t('acknowledged_today')} · <b className="num">{acked}</b></span>
            <a href="#/alerts">{t('view_all')} <ArrowRight className="flip" /></a>
          </div>
        </section>

        <section className="mini-chart card">
          <div className="panel-head">
            <h3 className="panel-title"><Activity /> {t('water_24h')}</h3>
            <span className="panel-sub">{t('observed')}</span>
          </div>
          <div className="big-line">
            <b className="num">{fmtNum(health?.water_24h?.max, 0)}</b><span>max cm</span>
            <span className="dim" style={{ marginInlineStart: 'auto' }}>min {fmtNum(health?.water_24h?.min, 0)} · avg {fmtNum(health?.water_24h?.mean, 0)}</span>
          </div>
          {chartOpt ? <Chart option={chartOpt} className="chart mini" /> : <div className="chart mini skeleton" />}
          <div className="sensor-grid">
            {sensors.map((m) => {
              const I = METRIC_ICON[m];
              return (
                <div className="sensor" key={m}>
                  <I /><span>{t(METRIC_KEY[m])}</span>
                  <b className="num">{fmtNum(L?.[m] as number, METRIC_DIGITS[m])}<small>{units[m]}</small></b>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </aside>
  );
}
