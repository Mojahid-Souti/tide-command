import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { config } from './config.js';

fs.mkdirSync(path.dirname(config.dbFile), { recursive: true });
export const db = new Database(config.dbFile);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Placeholder thresholds. The team will set real values after the lab tests and site survey.
export const DEFAULT_THRESHOLDS = {
  placeholder: true,
  high_water_cm: 250,
  critical_water_cm: null,
  water_hysteresis_cm: 2,
  low_battery_v: 11.8,
  battery_hysteresis_v: 0.1,
  offline_timeout_min: 30,
  rate_of_rise_cm_h: null,
  min_repeat_minutes: 10,
  poor_quality_samples: 6,
};

db.exec(`
CREATE TABLE IF NOT EXISTS stations (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT NOT NULL,
  lat           REAL NOT NULL,
  lng           REAL NOT NULL,
  source        TEXT NOT NULL DEFAULT 'thingspeak',
  channel_id    TEXT,
  read_key      TEXT,
  field_map     TEXT NOT NULL,
  thresholds    TEXT NOT NULL,
  last_entry_id INTEGER,
  last_eval_ts  INTEGER,
  online_state  TEXT,            -- 'online' | 'offline' | null (unknown)
  created_at    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS readings (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  station_id    INTEGER NOT NULL REFERENCES stations(id),
  entry_id      INTEGER,
  ts            INTEGER NOT NULL, -- measurement time (ThingSpeak created_at), epoch seconds UTC
  water_level   REAL,
  air_temp      REAL,
  air_pressure  REAL,
  humidity      REAL,
  battery       REAL,
  valid_samples REAL,
  status_code   INTEGER,
  signal        REAL,
  fetched_at    INTEGER NOT NULL,
  backfilled    INTEGER NOT NULL DEFAULT 0,
  UNIQUE (station_id, ts),
  UNIQUE (station_id, entry_id)
);
CREATE INDEX IF NOT EXISTS idx_readings_station_ts ON readings(station_id, ts);

CREATE TABLE IF NOT EXISTS alerts (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  station_id      INTEGER NOT NULL REFERENCES stations(id),
  type            TEXT NOT NULL,   -- high_water | critical_water | low_battery | station_silent | rate_of_rise
  severity        TEXT NOT NULL,   -- info | warning | critical
  status          TEXT NOT NULL,   -- active | acknowledged | resolved
  started_at      INTEGER NOT NULL,
  trigger_value   REAL,
  threshold       REAL,
  peak_value      REAL,
  last_value      REAL,
  acknowledged_at INTEGER,
  acknowledged_by TEXT,
  resolved_at     INTEGER,
  late_data       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_alerts_station_status ON alerts(station_id, status);

CREATE TABLE IF NOT EXISTS events (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  station_id  INTEGER,
  type        TEXT NOT NULL,
  ts          INTEGER NOT NULL,
  details     TEXT
);
CREATE INDEX IF NOT EXISTS idx_events_ts ON events(ts);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

export const now = () => Math.floor(Date.now() / 1000);

export function getSetting(key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? JSON.parse(row.value) : fallback;
}
export function setSetting(key, value) {
  db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, JSON.stringify(value));
}

export const DEFAULT_ACCENT = '#c5ef6a';
export const isHexColor = (v) => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);
export function getAccent() {
  const v = getSetting('theme_accent', DEFAULT_ACCENT);
  return isHexColor(v) ? v.toLowerCase() : DEFAULT_ACCENT;
}

function rowToStation(r) {
  if (!r) return null;
  return {
    ...r,
    field_map: JSON.parse(r.field_map),
    thresholds: { ...DEFAULT_THRESHOLDS, ...JSON.parse(r.thresholds) },
  };
}

export function listStations() {
  return db.prepare('SELECT * FROM stations ORDER BY id').all().map(rowToStation);
}
export function getStation(id) {
  return rowToStation(db.prepare('SELECT * FROM stations WHERE id = ?').get(id));
}

export function updateStation(id, patch) {
  const allowed = ['name', 'lat', 'lng', 'channel_id', 'read_key', 'field_map', 'thresholds',
    'last_entry_id', 'last_eval_ts', 'online_state', 'source'];
  const sets = [];
  const vals = [];
  for (const [k, v] of Object.entries(patch)) {
    if (!allowed.includes(k)) continue;
    sets.push(`${k} = ?`);
    vals.push(typeof v === 'object' && v !== null ? JSON.stringify(v) : v);
  }
  if (!sets.length) return getStation(id);
  db.prepare(`UPDATE stations SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id);
  return getStation(id);
}

export function logEvent(stationId, type, details = null, ts = now()) {
  const info = db.prepare('INSERT INTO events(station_id, type, ts, details) VALUES (?, ?, ?, ?)')
    .run(stationId, type, ts, details ? JSON.stringify(details) : null);
  return { id: Number(info.lastInsertRowid), station_id: stationId, type, ts, details };
}

/** Seed one station from .env on first run. The data model already supports more. */
export function ensureDefaultStation() {
  const count = db.prepare('SELECT COUNT(*) AS n FROM stations').get().n;
  if (count > 0) return;
  db.prepare(`INSERT INTO stations(name, lat, lng, source, channel_id, read_key, field_map, thresholds, created_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    config.defaultStation.name,
    config.defaultStation.lat,
    config.defaultStation.lng,
    config.dataSource === 'simulator' ? 'simulator' : 'thingspeak',
    config.thingspeak.channelId || null,
    config.thingspeak.readKey || null,
    JSON.stringify(config.fieldMap),
    JSON.stringify(DEFAULT_THRESHOLDS),
    now(),
  );
}
