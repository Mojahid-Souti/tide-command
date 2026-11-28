import { useEffect, useMemo, useState } from 'react';
import { Activity, BatteryMedium, Signal, Thermometer, HeartPulse, Waves, CalendarRange, Download } from 'lucide-react';
import { useApp } from '../store';
import { api, type Reading } from '../api';
import { Chart, lineOption, seriesData } from '../components/Chart';
import { METRIC_DIGITS, METRIC_ICON, METRIC_KEY, Ring } from '../components/common';
import { fmtAgo, fmtDateTime, fmtDuration, fmtNum, tzOffsetLabel } from '../format';
import { useAccent } from '../theme';

export type RangeKey = '24h' | '7d' | '30d' | 'custom';
const SPAN: Record<string, number> = { '24h': 86400, '7d': 7 * 86400, '30d': 30 * 86400 };

const toLocalInput = (ts: number) => {
  const d = new Date(ts * 1000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};

export function useRange() {
  const [range, setRange] = useState<RangeKey>('24h');
  const [custom, setCustom] = useState(() => {
    const n = Math.floor(Date.now() / 1000);
    return { from: toLocalInput(n - 3 * 86400), to: toLocalInput(n) };
  });
  const [applied, setApplied] = useState(custom);
  const bounds = (nowSec: number) => range === 'custom'
    ? { from: Math.floor(new Date(applied.from).getTime() / 1000), to: Math.floor(new Date(applied.to).getTime() / 1000) }
    : { from: nowSec - SPAN[range], to: nowSec };
  return { range, setRange, custom, setCustom, apply: () => setApplied(custom), applied, bounds };
}

export function RangePicker({ r }: { r: ReturnType<typeof useRange> }) {
  const { t } = useApp();
  return (
    <>
      <div className="seg">
        {(['24h', '7d', '30d', 'custom'] as RangeKey[]).map((k) => (
          <button key={k} className={r.range === k ? 'on' : ''} onClick={() => r.setRange(k)}>
            {t(k === '24h' ? 'range_24h' : k === '7d' ? 'range_7d' : k === '30d' ? 'range_30d' : 'custom')}
          </button>
        ))}
      </div>
      {r.range === 'custom' && (
        <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center', flexWrap: 'wrap' }}>
          <CalendarRange size={16} className="dim" />
          <input className="input" type="datetime-local" value={r.custom.from} onChange={(e) => r.setCustom({ ...r.custom, from: e.target.value })} style={{ width: 'auto' }} aria-label={t('from')} />
          <input className="input" type="datetime-local" value={r.custom.to} onChange={(e) => r.setCustom({ ...r.custom, to: e.target.value })} style={{ width: 'auto' }} aria-label={t('to')} />
          <button className="btn sm primary" onClick={r.apply}>{t('apply')}</button>
        </div>
      )}
    </>
  );
}

export function StationPage() {
  const { t, station, health, tz, lang, now, dataVersion, config } = useApp();
  const r = useRange();
  const [data, setData] = useState<{ rows: Reading[]; step: number; from: number; to: number } | null>(null);
  const [latest, setLatest] = useState<Record<string, { value: number; ts: number } | null>>({});

  useEffect(() => {
    if (!station) return;
    const { from, to } = r.bounds(Math.floor(Date.now() / 1000));
    api(`/stations/${station.id}/readings?from=${from}&to=${to}`).then(setData).catch(() => setData(null));
    api(`/stations/${station.id}/latest`).then(setLatest).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [station?.id, r.range, r.applied, r.range === 'custom' ? 0 : dataVersion]);

  const th = station?.thresholds;
  const fm = station?.field_map || {};
  const span = data ? data.to - data.from : 86400;
  const step = data?.step || (config?.expected_interval_min || 10) * 60;
  const accent = useAccent();

  const opts = useMemo(() => {
    if (!data) return null;
    const s = (k: keyof Reading) => seriesData(data.rows, k, step);
    const common = { tz, lang, spanSec: span };
    return {
      water: lineOption({
        ...common, zoom: true,
        series: [{ name: t('water_level'), data: s('water_level'), color: accent, area: true, unit: 'cm' }],
        thresholds: [
          ...(th?.high_water_cm != null ? [{ value: th.high_water_cm, label: `${t('high_water_line')} ${th.high_water_cm} cm`, color: '#ff6450' }] : []),
          ...(th?.critical_water_cm != null ? [{ value: th.critical_water_cm, label: `${t('critical_water')} ${th.critical_water_cm} cm`, color: '#ff3b6b' }] : []),
        ],
        max: th?.high_water_cm != null ? Math.ceil(Math.max(th.high_water_cm + 10, ...(data.rows.map((x) => x.water_level).filter((v) => v != null) as number[])) / 10) * 10 : undefined,
        min: data.rows.some((x) => x.water_level != null) ? Math.floor((Math.min(...(data.rows.map((x) => x.water_level).filter((v) => v != null) as number[])) - 5) / 10) * 10 : undefined,
      }),
      battery: lineOption({
        ...common,
        series: [{ name: t('battery'), data: s('battery'), color: '#7cc4ff', area: true, unit: 'V' }],
        thresholds: th?.low_battery_v != null ? [{ value: th.low_battery_v, label: `${t('low_battery_line')} ${th.low_battery_v} V`, color: '#f3b74f' }] : [],
        min: th?.low_battery_v != null ? Math.floor(Math.min(th.low_battery_v - 0.3, ...(data.rows.map((x) => x.battery).filter((v) => v != null) as number[])) * 10) / 10 : undefined,
      }),
      env: lineOption({
        ...common, legend: true,
        series: [
          { name: `${t('air_temp')} (°C)`, data: s('air_temp'), color: '#f3b74f', unit: '°C' },
          { name: `${t('humidity')} (%)`, data: s('humidity'), color: '#7cc4ff', unit: '%' },
          { name: `${t('air_pressure')} (hPa)`, data: s('air_pressure'), color: '#c9a7ff', unit: 'hPa', yAxisIndex: 1 },
        ],
        yAxes: [{}, { min: 'dataMin', max: 'dataMax' }],
      }),
      signal: lineOption({
        ...common,
        series: [{ name: t('signal'), data: s('signal'), color: '#c9a7ff', unit: fm.signal?.unit || '' }],
      }),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, th?.high_water_cm, th?.critical_water_cm, th?.low_battery_v, tz, lang, accent]);

  if (!station) return <div className="empty">{t('loading')}</div>;
  const s = station.status;
  const pill = s === 'online' ? 'ok' : s === 'warning' ? 'warn' : s === 'offline' ? 'crit' : '';
  const metrics = ['water_level', 'air_temp', 'air_pressure', 'humidity', 'battery', 'signal', 'valid_samples', 'status_code'];
  const code = latest.status_code?.value;
  const codeLabel = code != null ? config?.status_codes?.[String(code)]?.label : null;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{station.name} <span className={`pill ${pill}`}><span className={`dot ${s !== 'offline' ? 'live' : ''}`} />{t(s as any)}</span></h1>
          <p>{t('last_seen')}: {fmtDateTime(station.last_seen, tz, lang)} ({tzOffsetLabel(tz)}) · {fmtAgo(station.last_seen, now, t, lang)} · {station.lat.toFixed(4)}, {station.lng.toFixed(4)}</p>
        </div>
        <div className="page-tools">
          <RangePicker r={r} />
          {data && <a className="btn sm" href={`/api/stations/${station.id}/export.csv?from=${data.from}&to=${data.to}`}><Download /> CSV</a>}
        </div>
      </div>
      <div className="page-body">
        <div className="value-cards">
          {metrics.map((m) => {
            const I = METRIC_ICON[m];
            const v = latest[m];
            return (
              <div key={m} className={`vcard card ${m === 'water_level' ? 'primary' : ''}`}>
                <div className="top"><span><I /> {t(METRIC_KEY[m])}</span>{m === 'water_level' && <span className="pill ok">{t('live')}</span>}</div>
                <div className="v num">
                  {v ? fmtNum(v.value, METRIC_DIGITS[m]) : <span className="dim">{t('no_data')}</span>}
                  {v && <small>{m === 'status_code' ? (codeLabel || '') : fm[m]?.unit}</small>}
                </div>
                <div className="ts">{v ? `${fmtDateTime(v.ts, tz, lang)} · ${fmtAgo(v.ts, now, t, lang)}` : '—'}</div>
              </div>
            );
          })}
        </div>

        <div className="grid-2">
          <section className="chart-card glass">
            <div className="panel-head">
              <h3 className="panel-title"><Waves /> {t('water_level')} <span className="dim" style={{ fontSize: '0.75rem' }}>cm · {t('observed')}</span></h3>
            </div>
            {opts ? <Chart option={opts.water} className="chart tall" /> : <div className="chart tall skeleton" />}
          </section>
          <section className="health-panel glass">
            <h3 className="panel-title"><HeartPulse /> {t('station_health')}</h3>
            <div className="ring-row">
              <Ring value={health?.completeness ?? 0} target={health?.target ?? 95} size={104} />
              <div className="stat-list">
                <div><span>{t('records_24h')}</span><b className="num">{health?.received ?? '—'} / {health?.expected ?? 144}</b></div>
                <div><span>{t('target')}</span><b className="num">≥ {health?.target ?? 95}%</b></div>
                <div><span>{t('avg_valid')}</span><b className="num">{fmtNum(health?.avg_valid_samples)} / 10</b></div>
                <div><span>{t('time_since')}</span><b className="num">{health?.last_ts ? fmtDuration(now - health.last_ts, t) : '—'}</b></div>
              </div>
            </div>
            <div className="stat-list">
              <div><span>{t('poor_quality')}</span><b className="num">{health?.poor_quality ?? '—'}</b></div>
              <div><span>{t('backfilled_24h')}</span><b className="num">{health?.backfilled ?? '—'}</b></div>
            </div>
            <div>
              <div className="panel-sub" style={{ marginBottom: '0.5rem' }}>{t('offline_periods')}</div>
              {!health?.offline_periods_7d?.length ? <span className="pill ok">{t('none')}</span> : (
                <div className="stat-list">
                  {health.offline_periods_7d.slice(-5).reverse().map((p) => (
                    <div key={p.start}>
                      <span>{fmtDateTime(p.start, tz, lang)}{p.ongoing ? ` · ${t('ongoing')}` : ''}</span>
                      <b className={`num ${p.ongoing ? 'crit' : 'warn'}`}>{fmtDuration(p.duration_min * 60, t)}</b>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>

        <div className="grid-3">
          <section className="chart-card glass">
            <div className="panel-head"><h3 className="panel-title"><BatteryMedium /> {t('battery')} <span className="dim" style={{ fontSize: '0.75rem' }}>V</span></h3></div>
            {opts ? <Chart option={opts.battery} className="chart short" /> : <div className="chart short skeleton" />}
          </section>
          <section className="chart-card glass">
            <div className="panel-head"><h3 className="panel-title"><Thermometer /> {t('temp_press_hum')}</h3></div>
            {opts ? <Chart option={opts.env} className="chart short" /> : <div className="chart short skeleton" />}
          </section>
          <section className="chart-card glass">
            <div className="panel-head"><h3 className="panel-title"><Signal /> {t('signal')} <span className="dim" style={{ fontSize: '0.75rem' }}>{fm.signal?.unit}</span></h3></div>
            {opts ? <Chart option={opts.signal} className="chart short" /> : <div className="chart short skeleton" />}
          </section>
        </div>
        <p className="dim" style={{ fontSize: '0.72rem', margin: 0 }}><Activity size={11} style={{ verticalAlign: '-1px' }} /> {data?.rows.length ?? 0} {t('records')} · {t('time_local')}: {tz} ({tzOffsetLabel(tz)})</p>
      </div>
    </>
  );
}
