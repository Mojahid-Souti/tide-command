import { db, now, logEvent, updateStation } from './db.js';
import { broadcast } from './sse.js';

const getOpenStmt = db.prepare(
  "SELECT * FROM alerts WHERE station_id = ? AND type = ? AND status != 'resolved' ORDER BY id DESC LIMIT 1");
const lastResolvedStmt = db.prepare(
  "SELECT resolved_at FROM alerts WHERE station_id = ? AND type = ? AND status = 'resolved' ORDER BY resolved_at DESC LIMIT 1");

export const ALERT_META = {
  high_water:     { severity: 'warning',  metric: 'water_level' },
  critical_water: { severity: 'critical', metric: 'water_level' },
  rate_of_rise:   { severity: 'warning',  metric: 'water_level' },
  low_battery:    { severity: 'warning',  metric: 'battery' },
  station_silent: { severity: 'critical', metric: null },
};

function openAlert(station, type, at, value, threshold, { notify = true } = {}) {
  const t = station.thresholds;
  const last = lastResolvedStmt.get(station.id, type);
  // No alert spam: honour a minimum time between repeated alerts of the same type.
  if (last && at - last.resolved_at < (t.min_repeat_minutes || 0) * 60) return null;
  const info = db.prepare(`INSERT INTO alerts
      (station_id, type, severity, status, started_at, trigger_value, threshold, peak_value, last_value)
      VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?)`)
    .run(station.id, type, ALERT_META[type].severity, at, value, threshold, value, value);
  const alert = db.prepare('SELECT * FROM alerts WHERE id = ?').get(info.lastInsertRowid);
  logEvent(station.id, 'alert_opened', { alert_id: alert.id, type, value, threshold }, at);
  if (notify) broadcast('alert', { action: 'opened', alert });
  return alert;
}

function touchAlert(alert, value, higherIsWorse) {
  const peak = alert.peak_value == null ? value
    : higherIsWorse ? Math.max(alert.peak_value, value) : Math.min(alert.peak_value, value);
  db.prepare('UPDATE alerts SET last_value = ?, peak_value = ? WHERE id = ?').run(value, peak, alert.id);
}

function resolveAlert(alert, at, { notify = true } = {}) {
  db.prepare("UPDATE alerts SET status = 'resolved', resolved_at = ? WHERE id = ?").run(Math.max(at, alert.started_at), alert.id);
  const updated = db.prepare('SELECT * FROM alerts WHERE id = ?').get(alert.id);
  logEvent(alert.station_id, 'alert_resolved', { alert_id: alert.id, type: alert.type }, at);
  if (notify) broadcast('alert', { action: 'resolved', alert: updated });
  return updated;
}

export function acknowledgeAlert(id, by) {
  const a = db.prepare('SELECT * FROM alerts WHERE id = ?').get(id);
  if (!a || a.status !== 'active') return a;
  db.prepare("UPDATE alerts SET status = 'acknowledged', acknowledged_at = ?, acknowledged_by = ? WHERE id = ?")
    .run(now(), by || 'admin', id);
  const updated = db.prepare('SELECT * FROM alerts WHERE id = ?').get(id);
  broadcast('alert', { action: 'acknowledged', alert: updated });
  return updated;
}

/**
 * Threshold with hysteresis: opens above `limit`, resolves only once the value is
 * back past `limit - margin` (or `limit + margin` for "low" checks).
 */
function thresholdCheck(station, type, value, limit, margin, direction, at, opts) {
  if (limit == null || value == null) return;
  const open = getOpenStmt.get(station.id, type);
  const breached = direction === 'above' ? value > limit : value < limit;
  const cleared = direction === 'above' ? value < limit - margin : value > limit + margin;
  if (!open && breached) openAlert(station, type, at, value, limit, opts);
  else if (open) {
    touchAlert(open, value, direction === 'above');
    if (cleared) resolveAlert(open, at, opts);
  }
}

const prevLevelStmt = db.prepare(`
  SELECT ts, water_level FROM readings
  WHERE station_id = ? AND water_level IS NOT NULL AND ts BETWEEN ? AND ?
  ORDER BY ABS(ts - ?) LIMIT 1`);

function rateOfRise(stationId, r) {
  if (r.water_level == null) return null;
  const target = r.ts - 3600;
  const prev = prevLevelStmt.get(stationId, target - 900, target + 900, target);
  if (!prev) return null;
  const hours = (r.ts - prev.ts) / 3600;
  return hours > 0 ? (r.water_level - prev.water_level) / hours : null;
}

function evaluateOne(station, r, at, opts) {
  const t = station.thresholds;
  thresholdCheck(station, 'high_water', r.water_level, t.high_water_cm, t.water_hysteresis_cm ?? 0, 'above', at, opts);
  thresholdCheck(station, 'critical_water', r.water_level, t.critical_water_cm, t.water_hysteresis_cm ?? 0, 'above', at, opts);
  if (t.rate_of_rise_cm_h != null) {
    const rate = rateOfRise(station.id, r);
    if (rate != null) {
      // Simple threshold on the observed rise over the last hour (no prediction).
      thresholdCheck(station, 'rate_of_rise', Number(rate.toFixed(2)), t.rate_of_rise_cm_h,
        Math.max(0.5, t.rate_of_rise_cm_h * 0.2), 'above', at, opts);
    }
  }
  thresholdCheck(station, 'low_battery', r.battery, t.low_battery_v, t.battery_hysteresis_v ?? 0, 'below', at, opts);
}

/**
 * Runs on every newly stored record (including back-filled ones) in measurement-time order,
 * using the record's own timestamp for alert start/resolve times.
 */
export function evaluateRecords(station, records, { initial = false } = {}) {
  let lastEval = station.last_eval_ts ?? 0;
  const opts = { notify: !initial };
  for (const r of records) {
    if (r.ts <= lastEval) continue; // older than what we already evaluated (out-of-order arrival)
    evaluateOne(station, r, r.ts, opts);
    lastEval = r.ts;
  }
  if (lastEval !== (station.last_eval_ts ?? 0)) updateStation(station.id, { last_eval_ts: lastEval });
}

/** Re-check the newest record right away, e.g. after an admin changes thresholds. */
export function reevaluateLatest(station) {
  const r = db.prepare('SELECT * FROM readings WHERE station_id = ? ORDER BY ts DESC LIMIT 1').get(station.id);
  if (!r) return;
  // Clear alerts whose threshold was removed
  const t = station.thresholds;
  const removed = { high_water: t.high_water_cm, critical_water: t.critical_water_cm,
    rate_of_rise: t.rate_of_rise_cm_h, low_battery: t.low_battery_v };
  for (const [type, limit] of Object.entries(removed)) {
    if (limit == null) {
      const open = getOpenStmt.get(station.id, type);
      if (open) resolveAlert(open, now());
    }
  }
  // Ignore cooldown here: the operator just changed the rules on purpose.
  evaluateOne({ ...station, thresholds: { ...t, min_repeat_minutes: 0 } }, r, now(), { notify: true });
}

/**
 * Offline detection runs in the backend on a timer, because a silent station cannot raise an alert itself.
 */
export function checkOnline(station) {
  const latest = db.prepare('SELECT MAX(ts) AS ts FROM readings WHERE station_id = ?').get(station.id).ts;
  if (latest == null) return { online: null, last_seen: null };
  const timeout = (station.thresholds.offline_timeout_min || 30) * 60;
  const t = now();
  const online = t - latest <= timeout;
  const open = getOpenStmt.get(station.id, 'station_silent');
  const minutes = Math.round((t - latest) / 60);

  if (!online) {
    if (!open) openAlert({ ...station, thresholds: { ...station.thresholds, min_repeat_minutes: 0 } },
      'station_silent', t, minutes, station.thresholds.offline_timeout_min);
    else touchAlert(open, minutes, true);
    if (station.online_state !== 'offline') {
      updateStation(station.id, { online_state: 'offline' });
      broadcast('event', logEvent(station.id, 'station_offline', { last_seen: latest }, t));
      broadcast('status', { station_id: station.id, online: false, last_seen: latest });
    }
  } else {
    if (open) resolveAlert(open, t);
    if (station.online_state !== 'online') {
      const wasOffline = station.online_state === 'offline';
      updateStation(station.id, { online_state: 'online' });
      if (wasOffline) {
        const since = db.prepare("SELECT ts, details FROM events WHERE station_id = ? AND type = 'station_offline' ORDER BY ts DESC LIMIT 1").get(station.id);
        broadcast('event', logEvent(station.id, 'station_online', {
          offline_detected_at: since?.ts ?? null,
          last_seen_before: since ? JSON.parse(since.details || '{}').last_seen : null,
        }, t));
      }
      broadcast('status', { station_id: station.id, online: true, last_seen: latest });
    }
  }
  return { online, last_seen: latest };
}
