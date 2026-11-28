import express from 'express';
import { db, now, listStations, getStation, updateStation, getSetting, setSetting, logEvent, DEFAULT_THRESHOLDS, getAccent, isHexColor } from './db.js';
import { config, METRICS } from './config.js';
import { login, requireAdmin, requireViewer } from './auth.js';
import { acknowledgeAlert, reevaluateLatest, checkOnline } from './alerts.js';
import { health, latestPerMetric } from './health.js';
import { sseHandler, broadcast } from './sse.js';
import { syncState } from './poller.js';
import { simulatorAction, simulatorState } from './simulator.js';

export const api = express.Router();

const displayTz = () => getSetting('display_timezone', 'Asia/Muscat');

function stationSummary(st) {
  const latest = db.prepare('SELECT * FROM readings WHERE station_id = ? ORDER BY ts DESC LIMIT 1').get(st.id) || null;
  const active = db.prepare("SELECT type, severity FROM alerts WHERE station_id = ? AND status != 'resolved'").all(st.id);
  const timeout = st.thresholds.offline_timeout_min * 60;
  let status = 'unknown';
  if (latest) {
    if (now() - latest.ts > timeout) status = 'offline';
    else if (active.length || (st.thresholds.low_battery_v != null && latest.battery != null && latest.battery < st.thresholds.low_battery_v)) status = 'warning';
    else status = 'online';
  }
  return {
    id: st.id,
    name: st.name,
    lat: st.lat,
    lng: st.lng,
    source: config.dataSource,
    status,
    last_seen: latest?.ts ?? null,
    latest,
    active_alerts: active,
    thresholds: st.thresholds,
    field_map: st.field_map,
  };
}

const parseRange = (q) => {
  const to = q.to ? Number(q.to) : now();
  const from = q.from ? Number(q.from) : to - 86400;
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) throw Object.assign(new Error('Bad range'), { status: 400 });
  return { from, to };
};

const station = (req) => {
  const st = getStation(Number(req.params.id));
  if (!st) throw Object.assign(new Error('Station not found'), { status: 404 });
  return st;
};

const wrap = (fn) => (req, res, next) => {
  try {
    const out = fn(req, res);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (e) {
    next(e);
  }
};

// ---------- public ----------
api.get('/config', wrap(() => ({
  app_name: config.appName,
  mapbox_token: config.mapboxToken,
  public_view: config.publicView,
  data_source: config.dataSource,
  display_timezone: displayTz(),
  theme_accent: getAccent(),
  expected_interval_min: config.expectedIntervalMinutes,
  status_codes: config.statusCodes,
  metrics: METRICS,
})));

api.post('/auth/login', express.json(), (req, res) => {
  const r = login(req.body?.password || '');
  if (!r) return res.status(401).json({ error: 'Wrong password' });
  res.json(r);
});
api.get('/auth/me', (req, res) => res.json({ user: req.user }));

// ---------- read-only (public view or logged in) ----------
api.use(requireViewer);

api.get('/stream', sseHandler);

api.get('/stations', wrap(() => listStations().map(stationSummary)));
api.get('/stations/:id', wrap((req) => stationSummary(station(req))));
api.get('/stations/:id/latest', wrap((req) => latestPerMetric(station(req).id)));
api.get('/stations/:id/health', wrap((req) => health(station(req))));

api.get('/stations/:id/readings', wrap((req) => {
  const st = station(req);
  const { from, to } = parseRange(req.query);
  const step = config.expectedIntervalMinutes * 60;
  const maxPoints = 6000;
  const span = to - from;
  if (span / step <= maxPoints) {
    const rows = db.prepare(`SELECT ts, ${METRICS.join(', ')}, backfilled FROM readings
                             WHERE station_id = ? AND ts BETWEEN ? AND ? ORDER BY ts`).all(st.id, from, to);
    return { from, to, step, rows };
  }
  // Long custom ranges: average into buckets (empty buckets stay empty, so gaps survive)
  const bucket = Math.ceil(span / maxPoints / step) * step;
  const cols = METRICS.map((m) => (m === 'status_code' ? `MAX(${m}) AS ${m}` : `ROUND(AVG(${m}), 2) AS ${m}`)).join(', ');
  const rows = db.prepare(`SELECT (ts / ${bucket}) * ${bucket} AS ts, ${cols}, MAX(backfilled) AS backfilled FROM readings
                           WHERE station_id = ? AND ts BETWEEN ? AND ? GROUP BY ts / ${bucket} ORDER BY ts`).all(st.id, from, to);
  return { from, to, step: bucket, rows };
}));

api.get('/stations/:id/export.csv', (req, res, next) => {
  try {
    const st = station(req);
    const { from, to } = parseRange(req.query);
    const tz = displayTz();
    const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    const rows = db.prepare(`SELECT * FROM readings WHERE station_id = ? AND ts BETWEEN ? AND ? ORDER BY ts`).all(st.id, from, to);
    const head = ['timestamp_utc', `local_time (${tz})`, 'entry_id',
      ...METRICS.map((m) => `${m}${st.field_map[m]?.unit ? ` (${st.field_map[m].unit})` : ''}`), 'backfilled'];
    const esc = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const lines = [head.map(esc).join(',')];
    for (const r of rows) {
      lines.push([new Date(r.ts * 1000).toISOString(), fmt.format(new Date(r.ts * 1000)), r.entry_id,
        ...METRICS.map((m) => r[m]), r.backfilled].map(esc).join(','));
    }
    const name = `${st.name.replace(/[^\w-]+/g, '_')}_${new Date(from * 1000).toISOString().slice(0, 10)}_${new Date(to * 1000).toISOString().slice(0, 10)}.csv`;
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="${name}"`);
    res.send('﻿' + lines.join('\r\n'));
  } catch (e) { next(e); }
});

api.get('/alerts', wrap((req) => {
  const where = [];
  const args = [];
  if (req.query.status === 'open') where.push("status != 'resolved'");
  else if (req.query.status) { where.push('status = ?'); args.push(req.query.status); }
  if (req.query.type) { where.push('type = ?'); args.push(req.query.type); }
  if (req.query.station) { where.push('station_id = ?'); args.push(Number(req.query.station)); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(500, Number(req.query.limit) || 100);
  const offset = Number(req.query.offset) || 0;
  const items = db.prepare(`SELECT * FROM alerts ${w}
      ORDER BY CASE status WHEN 'active' THEN 0 WHEN 'acknowledged' THEN 1 ELSE 2 END, started_at DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, offset);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM alerts ${w}`).get(...args).n;
  return { total, items };
}));

api.get('/events', wrap((req) => {
  const limit = Math.min(200, Number(req.query.limit) || 30);
  return db.prepare('SELECT * FROM events ORDER BY ts DESC, id DESC LIMIT ?').all(limit)
    .map((e) => ({ ...e, details: e.details ? JSON.parse(e.details) : null }));
}));

api.get('/status', wrap(() => ({
  server_time: now(),
  data_source: config.dataSource,
  sync: Object.fromEntries(syncState),
  simulator: config.dataSource === 'simulator' ? simulatorState() : null,
})));

// ---------- admin ----------
api.post('/alerts/:id/ack', requireAdmin, wrap((req) => {
  const a = acknowledgeAlert(Number(req.params.id), 'admin');
  if (!a) throw Object.assign(new Error('Alert not found'), { status: 404 });
  return a;
}));

api.get('/settings', requireAdmin, wrap(() => {
  const st = listStations()[0];
  return {
    station: {
      id: st.id, name: st.name, lat: st.lat, lng: st.lng,
      channel_id: st.channel_id || config.thingspeak.channelId || '',
      read_key_set: Boolean(st.read_key || config.thingspeak.readKey),
      field_map: st.field_map,
      thresholds: st.thresholds,
    },
    display_timezone: displayTz(),
    theme_accent: getAccent(),
    data_source: config.dataSource,
    defaults: DEFAULT_THRESHOLDS,
  };
}));

const numOrNull = (v) => (v === '' || v === null || v === undefined ? null : Number(v));

api.put('/settings', requireAdmin, express.json(), wrap((req) => {
  const body = req.body || {};
  const st = getStation(Number(body.station?.id) || listStations()[0].id);
  const s = body.station || {};
  const patch = {};
  if (typeof s.name === 'string' && s.name.trim()) patch.name = s.name.trim().slice(0, 80);
  if (s.lat !== undefined) {
    const lat = Number(s.lat);
    if (!(lat >= -90 && lat <= 90)) throw Object.assign(new Error('Latitude must be between -90 and 90'), { status: 400 });
    patch.lat = lat;
  }
  if (s.lng !== undefined) {
    const lng = Number(s.lng);
    if (!(lng >= -180 && lng <= 180)) throw Object.assign(new Error('Longitude must be between -180 and 180'), { status: 400 });
    patch.lng = lng;
  }
  if (typeof s.channel_id === 'string' && s.channel_id.trim() !== (st.channel_id || config.thingspeak.channelId || '')) {
    patch.channel_id = s.channel_id.trim() || null;
    patch.last_entry_id = null;
  }
  if (typeof s.read_key === 'string' && s.read_key.trim()) patch.read_key = s.read_key.trim();
  if (s.read_key_clear) patch.read_key = null;
  if (s.field_map && typeof s.field_map === 'object') {
    const fm = { ...st.field_map };
    for (const m of METRICS) {
      if (!s.field_map[m]) continue;
      const f = Number(s.field_map[m].field);
      if (!(f >= 1 && f <= 8)) throw Object.assign(new Error(`Field for ${m} must be 1-8`), { status: 400 });
      fm[m] = { ...fm[m], field: f, ...(s.field_map[m].unit !== undefined ? { unit: String(s.field_map[m].unit).slice(0, 12) } : {}) };
    }
    patch.field_map = fm;
  }
  if (s.thresholds && typeof s.thresholds === 'object') {
    const t = { ...st.thresholds };
    for (const k of Object.keys(DEFAULT_THRESHOLDS)) {
      if (k === 'placeholder' || !(k in s.thresholds)) continue;
      const v = numOrNull(s.thresholds[k]);
      if (v !== null && !Number.isFinite(v)) throw Object.assign(new Error(`Invalid value for ${k}`), { status: 400 });
      if (k === 'offline_timeout_min' && v === null) continue;
      t[k] = v;
    }
    if (t.offline_timeout_min == null || t.offline_timeout_min < 5) t.offline_timeout_min = Math.max(5, t.offline_timeout_min ?? 30);
    t.placeholder = false;
    patch.thresholds = t;
  }
  // Validate the accent before anything is written, so a bad value never causes a partial save
  if (body.theme_accent !== undefined && !isHexColor(body.theme_accent)) {
    throw Object.assign(new Error('Accent color must be a 6-digit hex value like #c5ef6a'), { status: 400 });
  }
  const updated = updateStation(st.id, patch);
  if (body.theme_accent !== undefined) setSetting('theme_accent', body.theme_accent.toLowerCase());
  if (body.display_timezone) {
    try {
      new Intl.DateTimeFormat('en', { timeZone: body.display_timezone });
      setSetting('display_timezone', body.display_timezone);
    } catch {
      throw Object.assign(new Error('Unknown time zone'), { status: 400 });
    }
  }
  logEvent(st.id, 'settings_changed', { keys: Object.keys(patch) });
  if (patch.thresholds) {
    reevaluateLatest(updated);
    checkOnline(updated);
  }
  broadcast('settings', { station_id: st.id });
  return { ok: true };
}));

api.post('/sim/:action', requireAdmin, wrap((req) => {
  if (config.dataSource !== 'simulator') throw Object.assign(new Error('Simulator is not enabled'), { status: 400 });
  return simulatorAction(req.params.action);
}));

api.use((err, _req, res, _next) => {
  if (!err.status) console.error(err);
  res.status(err.status || 500).json({ error: err.message || 'Server error' });
});
