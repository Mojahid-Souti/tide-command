import { db, now } from './db.js';
import { config, METRICS } from './config.js';

export function latestPerMetric(stationId) {
  const out = {};
  for (const m of METRICS) {
    const r = db.prepare(`SELECT ts, ${m} AS v FROM readings WHERE station_id = ? AND ${m} IS NOT NULL ORDER BY ts DESC LIMIT 1`).get(stationId);
    out[m] = r ? { value: r.v, ts: r.ts } : null;
  }
  return out;
}

export function offlinePeriods(stationId, from, to, timeoutMin) {
  const rows = db.prepare('SELECT ts FROM readings WHERE station_id = ? AND ts BETWEEN ? AND ? ORDER BY ts').all(stationId, from - 86400, to);
  const timeout = timeoutMin * 60;
  const periods = [];
  for (let i = 1; i < rows.length; i++) {
    const gap = rows[i].ts - rows[i - 1].ts;
    if (gap > timeout && rows[i].ts >= from) {
      periods.push({ start: rows[i - 1].ts, end: rows[i].ts, duration_min: Math.round(gap / 60), ongoing: false });
    }
  }
  const last = rows.at(-1)?.ts;
  if (last && to - last > timeout && to >= now() - 60) {
    periods.push({ start: last, end: null, duration_min: Math.round((to - last) / 60), ongoing: true });
  }
  return periods;
}

export function health(station) {
  const t = now();
  const step = config.expectedIntervalMinutes * 60;
  const expected = Math.round(86400 / step);
  const from = t - 86400;
  const rows = db.prepare(`SELECT ts, water_level, valid_samples, backfilled FROM readings
                           WHERE station_id = ? AND ts > ? ORDER BY ts`).all(station.id, from);
  const valid = rows.filter((r) => r.valid_samples != null);
  const poorLimit = station.thresholds.poor_quality_samples ?? 6;

  // 144 ten-minute slots for the last 24 h: ok / late (back-filled) / missing
  const slotStart = Math.floor(t / step) * step - (expected - 1) * step;
  const slots = Array.from({ length: expected }, (_, i) => ({ ts: slotStart + i * step, s: 'missing', v: null }));
  for (const r of rows) {
    const i = Math.floor((r.ts - slotStart) / step);
    if (i < 0 || i >= expected) continue;
    const slot = slots[i];
    if (slot.s === 'missing' || slot.s === 'late') slot.s = r.backfilled ? 'late' : 'ok';
    slot.v = r.water_level;
  }
  // The current slot is not "missing" until its upload is due
  const lastSlot = slots.at(-1);
  if (lastSlot.s === 'missing' && t - lastSlot.ts < step) lastSlot.s = 'pending';

  const last = db.prepare('SELECT MAX(ts) AS ts FROM readings WHERE station_id = ?').get(station.id).ts;
  const total = db.prepare('SELECT COUNT(*) AS n FROM readings WHERE station_id = ?').get(station.id).n;
  const day24 = db.prepare(`SELECT MIN(water_level) AS min, MAX(water_level) AS max, AVG(water_level) AS mean
                            FROM readings WHERE station_id = ? AND ts > ?`).get(station.id, from);

  return {
    window_hours: 24,
    received: rows.length,
    expected,
    completeness: Math.min(100, Math.round((rows.length / expected) * 1000) / 10),
    target: 95,
    avg_valid_samples: valid.length ? Math.round((valid.reduce((s, r) => s + r.valid_samples, 0) / valid.length) * 10) / 10 : null,
    poor_quality: valid.filter((r) => r.valid_samples < poorLimit).length,
    backfilled: rows.filter((r) => r.backfilled).length,
    last_ts: last,
    seconds_since_last: last ? t - last : null,
    total_records: total,
    water_24h: day24,
    slots,
    offline_periods_7d: offlinePeriods(station.id, t - 7 * 86400, t, station.thresholds.offline_timeout_min),
  };
}
