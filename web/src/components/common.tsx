import {
  Waves, BatteryWarning, RadioTower, TrendingUp, TriangleAlert, Thermometer, Gauge, Droplets, BatteryMedium,
  Signal, ScanLine, Hash, CloudUpload, Wifi, WifiOff, CircleCheck, Settings2, RefreshCw, History, type LucideIcon,
} from 'lucide-react';
import type { Key } from '../i18n';

export const ALERT_ICON: Record<string, LucideIcon> = {
  high_water: Waves, critical_water: TriangleAlert, low_battery: BatteryWarning, station_silent: RadioTower, rate_of_rise: TrendingUp,
};
export const ALERT_GROUP: Record<string, 'water' | 'power' | 'link'> = {
  high_water: 'water', critical_water: 'water', rate_of_rise: 'water', low_battery: 'power', station_silent: 'link',
};
export const SEV_CLASS: Record<string, string> = { critical: 'crit', warning: 'warn', info: 'info' };
export const SEV_RANK: Record<string, number> = { critical: 0, warning: 1, info: 2 };

export const METRIC_ICON: Record<string, LucideIcon> = {
  water_level: Waves, air_temp: Thermometer, air_pressure: Gauge, humidity: Droplets, battery: BatteryMedium,
  signal: Signal, valid_samples: ScanLine, status_code: Hash,
};
export const METRIC_KEY: Record<string, Key> = {
  water_level: 'water_level', air_temp: 'air_temp', air_pressure: 'air_pressure', humidity: 'humidity',
  battery: 'battery', signal: 'signal', valid_samples: 'valid_samples', status_code: 'status_code',
};
export const METRIC_DIGITS: Record<string, number> = {
  water_level: 1, air_temp: 1, air_pressure: 1, humidity: 0, battery: 2, signal: 0, valid_samples: 0, status_code: 0,
};

export const EVENT_ICON: Record<string, { icon: LucideIcon; cls: string }> = {
  station_offline: { icon: WifiOff, cls: 'crit' },
  station_online: { icon: Wifi, cls: 'ok' },
  backfill_received: { icon: CloudUpload, cls: 'info' },
  alert_opened: { icon: TriangleAlert, cls: 'warn' },
  alert_resolved: { icon: CircleCheck, cls: 'ok' },
  settings_changed: { icon: Settings2, cls: 'info' },
  sync_error: { icon: RefreshCw, cls: 'crit' },
  sync_recovered: { icon: RefreshCw, cls: 'ok' },
  initial_sync: { icon: History, cls: 'info' },
};

/** Dot-matrix sparkline (columns of dots), the signature mini visual of the dashboard. */
export function DotMatrix({ values, cols = 16, rows = 6, amber = false, min, max }: {
  values: (number | null)[]; cols?: number; rows?: number; amber?: boolean; min?: number; max?: number;
}) {
  const n = values.length;
  const buckets: (number | null)[] = Array.from({ length: cols }, (_, c) => {
    const slice = values.slice(Math.floor((c * n) / cols), Math.floor(((c + 1) * n) / cols)).filter((v) => v != null) as number[];
    return slice.length ? slice.reduce((a, b) => a + b, 0) / slice.length : null;
  });
  const real = buckets.filter((v) => v != null) as number[];
  const lo = min ?? (real.length ? Math.min(...real) : 0);
  const hi = max ?? (real.length ? Math.max(...real) : 1);
  const cells = [];
  for (let c = 0; c < cols; c++) {
    const v = buckets[c];
    const lvl = v == null ? 0 : Math.max(1, Math.round(((v - lo) / (hi - lo || 1)) * rows));
    for (let r = rows - 1; r >= 0; r--) cells.push(<i key={`${c}-${r}`} className={r < lvl ? 'on' : ''} />);
  }
  return <div className={`dotmatrix ${amber ? 'amber' : ''}`} style={{ gridTemplateRows: `repeat(${rows}, auto)` }} aria-hidden>{cells}</div>;
}

export function Ring({ value, target, size = 100 }: { value: number; target?: number; size?: number }) {
  const r = 42;
  const c = 2 * Math.PI * r;
  const color = target != null && value < target ? 'var(--amber)' : 'var(--accent)';
  const tAngle = target != null ? (target / 100) * 360 : null;
  return (
    <div className="ring" style={{ width: `${size / 16}rem`, height: `${size / 16}rem` }}>
      <svg viewBox="0 0 100 100">
        <circle cx="50" cy="50" r={r} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="7" />
        <circle cx="50" cy="50" r={r} fill="none" stroke={color} strokeWidth="7" strokeLinecap="round"
          strokeDasharray={`${(Math.min(100, value) / 100) * c} ${c}`} style={{ filter: `drop-shadow(0 0 6px ${target != null && value < target ? 'rgba(243,183,79,0.35)' : 'var(--accent-glow)'})` }} />
        {tAngle != null && (
          <line x1="50" y1="2" x2="50" y2="14" stroke="rgba(255,255,255,0.7)" strokeWidth="2" transform={`rotate(${tAngle} 50 50)`} />
        )}
      </svg>
      <b className="num">{value.toFixed(value >= 99.95 ? 0 : 1)}%</b>
    </div>
  );
}
