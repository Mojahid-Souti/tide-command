import { db, now, logEvent, getStation } from './db.js';
import { METRICS, config } from './config.js';
import { evaluateRecords, checkOnline } from './alerts.js';
import { broadcast } from './sse.js';

const insertStmt = db.prepare(`
  INSERT OR IGNORE INTO readings
    (station_id, entry_id, ts, water_level, air_temp, air_pressure, humidity, battery,
     valid_samples, status_code, signal, fetched_at, backfilled)
  VALUES
    (@station_id, @entry_id, @ts, @water_level, @air_temp, @air_pressure, @humidity, @battery,
     @valid_samples, @status_code, @signal, @fetched_at, @backfilled)
`);

const toNum = (v) => {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (s === '' || s.toLowerCase() === 'nan' || s.toLowerCase() === 'null') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/**
 * Convert a ThingSpeak feed entry into a reading using the station's field mapping.
 * Always uses created_at (true measurement time), never the fetch time.
 */
export function fromThingSpeak(entry, fieldMap) {
  const ts = Math.floor(Date.parse(entry.created_at) / 1000);
  if (!Number.isFinite(ts)) return null;
  const values = {};
  for (const m of METRICS) {
    const f = fieldMap[m]?.field;
    values[m] = f ? toNum(entry[`field${f}`]) : null;
  }
  if (values.status_code !== null) values.status_code = Math.round(values.status_code);
  return { entry_id: entry.entry_id ?? null, ts, values };
}

/**
 * Idempotent insert (unique on station+ts and station+entry_id).
 * Returns only the rows that were actually new, sorted by measurement time.
 */
export function ingest(stationId, records, { initial = false } = {}) {
  const fetchedAt = now();
  // A record counts as back-filled when it arrives well after it was measured.
  const lateAfter = Math.max(15, config.expectedIntervalMinutes * 1.5) * 60;
  const inserted = [];
  const tx = db.transaction((recs) => {
    for (const r of recs) {
      if (!r) continue;
      const row = {
        station_id: stationId,
        entry_id: r.entry_id,
        ts: r.ts,
        fetched_at: fetchedAt,
        backfilled: r.backfilled != null ? (r.backfilled ? 1 : 0) : (!initial && fetchedAt - r.ts > lateAfter ? 1 : 0),
        ...Object.fromEntries(METRICS.map((m) => [m, r.values[m] ?? null])),
      };
      const info = insertStmt.run(row);
      if (info.changes) inserted.push({ id: Number(info.lastInsertRowid), ...row });
    }
  });
  tx(records);
  inserted.sort((a, b) => a.ts - b.ts);
  return inserted;
}

/** Ingest + alert evaluation + push to browsers. Used by both the poller and the simulator. */
export function processNew(stationId, records, { initial = false } = {}) {
  const inserted = ingest(stationId, records, { initial });
  if (!inserted.length) return inserted;

  const maxEntry = inserted.reduce((m, r) => (r.entry_id != null && r.entry_id > m ? r.entry_id : m), -1);
  if (maxEntry >= 0) {
    db.prepare('UPDATE stations SET last_entry_id = MAX(COALESCE(last_entry_id, 0), ?) WHERE id = ?').run(maxEntry, stationId);
  }

  const late = inserted.filter((r) => r.backfilled);
  if (late.length && !initial) {
    const ev = logEvent(stationId, 'backfill_received', {
      count: late.length,
      from: late[0].ts,
      to: late[late.length - 1].ts,
    });
    broadcast('event', ev);
  }

  evaluateRecords(getStation(stationId), inserted, { initial });
  checkOnline(getStation(stationId));

  const latest = inserted[inserted.length - 1];
  broadcast('readings', { station_id: stationId, count: inserted.length, latest_ts: latest.ts });
  return inserted;
}
