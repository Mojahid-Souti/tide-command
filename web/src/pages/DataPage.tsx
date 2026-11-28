import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { useApp } from '../store';
import { api, type Reading } from '../api';
import { RangePicker, useRange } from './StationPage';
import { METRIC_DIGITS, METRIC_KEY } from '../components/common';
import { fmtFull, fmtNum, fmtUtc, tzOffsetLabel } from '../format';

const METRICS = ['water_level', 'air_temp', 'air_pressure', 'humidity', 'battery', 'valid_samples', 'status_code', 'signal'];

export function DataPage() {
  const { t, station, tz, lang, dataVersion } = useApp();
  const r = useRange();
  const [data, setData] = useState<{ rows: Reading[]; from: number; to: number; step: number } | null>(null);
  const [shown, setShown] = useState(300);

  useEffect(() => {
    if (!station) return;
    const { from, to } = r.bounds(Math.floor(Date.now() / 1000));
    api(`/stations/${station.id}/readings?from=${from}&to=${to}`).then(setData).catch(() => setData(null));
    setShown(300);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [station?.id, r.range, r.applied, r.range === 'custom' ? 0 : dataVersion]);

  const rows = data ? [...data.rows].reverse() : [];
  const fm = station?.field_map || {};
  const aggregated = data && data.step > 600;

  return (
    <>
      <div className="page-head">
        <div>
          <h1>{t('data_title')}</h1>
          <p>{t('data_sub')} · {rows.length} {t('rows')} · {t('showing_latest')}{aggregated ? ' · averaged for display, CSV has every record' : ''}</p>
        </div>
        <div className="page-tools">
          <RangePicker r={r} />
          {station && data && (
            <a className="btn primary" href={`/api/stations/${station.id}/export.csv?from=${data.from}&to=${data.to}`}><Download /> {t('export_csv')}</a>
          )}
        </div>
      </div>
      <div className="page-body">
        <div className="table-wrap glass">
          <table className="data">
            <thead>
              <tr>
                <th>{t('time_local')} ({tzOffsetLabel(tz)})</th>
                <th>{t('time_utc')}</th>
                {METRICS.map((m) => <th key={m}>{t(METRIC_KEY[m])}{fm[m]?.unit ? ` (${fm[m].unit})` : ''}</th>)}
                <th>{t('backfilled')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, shown).map((row) => (
                <tr key={row.ts}>
                  <td className="num">{fmtFull(row.ts, tz, lang)}</td>
                  <td className="num dim">{fmtUtc(row.ts)}</td>
                  {METRICS.map((m) => {
                    const v = (row as any)[m];
                    return <td key={m} className={`num ${v == null ? 'na' : ''}`}>{v == null ? t('no_data') : fmtNum(v, METRIC_DIGITS[m])}</td>;
                  })}
                  <td>{row.backfilled ? <span className="pill warn">{t('yes')}</span> : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!rows.length && <div className="empty">{data ? t('no_data') : t('loading')}</div>}
        </div>
        {rows.length > shown && (
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <button className="btn" onClick={() => setShown((s) => s + 500)}>+ 500 ({rows.length - shown})</button>
          </div>
        )}
      </div>
    </>
  );
}
