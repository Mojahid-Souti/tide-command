/**
 * Demo data source (DATA_SOURCE=simulator). Generates fake station records so the dashboard
 * can be developed and demonstrated before the real station is online. The water level uses
 * a few sine waves only to look realistic; it is TEST DATA, not a prediction.
 * Records go through the same ingest + alert path as real ThingSpeak data.
 */
import { db, listStations, now, logEvent } from './db.js';
import { config } from './config.js';
import { processNew } from './ingest.js';
import { broadcast } from './sse.js';

const H = 3600;
const scenario = { paused: false, pausedAt: null, surge: 0, batteryLow: false, poorQuality: false };
let entryCounter = 0;

const rnd = (a, b) => a + Math.random() * (b - a);
const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

function sample(ts, { surge = 0, batteryLow = false, poorQuality = false } = {}) {
  const t = ts / H;
  const level = 170
    + 50 * Math.sin((2 * Math.PI * t) / 12.42)
    + 15 * Math.sin((2 * Math.PI * t) / 12.0 + 1.1)
    + 12 * Math.sin((2 * Math.PI * t) / 23.93 + 0.4)
    + surge + rnd(-1.5, 1.5);
  const localHour = ((ts / H + 4) % 24 + 24) % 24; // Asia/Muscat
  const sun = Math.max(0, Math.sin(((localHour - 6) / 12) * Math.PI));
  const temp = 25 + 6 * sun + rnd(-0.4, 0.4);
  const battery = batteryLow ? rnd(11.45, 11.65) : 12.35 + 0.55 * sun + rnd(-0.03, 0.03);
  const valid = poorQuality ? Math.floor(rnd(3, 7)) : Math.random() < 0.9 ? 10 : Math.floor(rnd(7, 10));
  return {
    water_level: round(level),
    air_temp: round(temp),
    air_pressure: round(1011 + 2 * Math.sin((2 * Math.PI * t) / 12) + rnd(-0.3, 0.3)),
    humidity: round(Math.min(98, Math.max(25, 72 - 22 * sun + rnd(-3, 3))), 0),
    battery: round(battery, 2),
    valid_samples: valid,
    status_code: 0,
    signal: Math.round(rnd(-84, -68)),
  };
}

function record(ts, opts, extra = {}) {
  entryCounter += 1;
  const values = sample(ts, opts);
  // Occasionally drop a value to exercise "no data" handling
  if (Math.random() < 0.01) values.air_pressure = null;
  return { entry_id: entryCounter, ts, values, ...extra };
}

function seedHistory(stationId) {
  const step = config.expectedIntervalMinutes * 60;
  const end = Math.floor(now() / step) * step - step;
  const start = end - config.simulator.historyDays * 24 * H;
  const recs = [];
  for (let ts = start; ts <= end; ts += step) {
    const age = (end - ts) / H;
    if (age > 118 && age < 121.5) continue;            // a 3.5 h outage ~5 days ago
    if (age > 6 && age < 6.6) continue;                 // a few missed uploads today
    if (Math.random() < 0.008) continue;                // rare random misses
    const surge = age > 238 && age < 250 ? 45 : 0;      // one storm surge ~10 days ago
    const backfilled = age > 14 && age < 16;            // a back-filled batch earlier today
    const batteryLow = age > 400 && age < 404;
    recs.push(record(ts, { surge, batteryLow }, { backfilled }));
  }
  processNew(stationId, recs, { initial: true });
  logEvent(stationId, 'initial_sync', { records: recs.length, simulated: true });
  console.log(`[simulator] seeded ${recs.length} historical records`);
}

let lastLiveTs = 0;
function emit(stationId) {
  if (scenario.paused) return;
  // Keep timestamps unique when demo buttons are pressed in quick succession
  const ts = Math.max(now(), lastLiveTs + 1);
  lastLiveTs = ts;
  processNew(stationId, [record(ts, scenario)]);
}

export function startSimulator() {
  for (const st of listStations()) {
    const maxEntry = db.prepare('SELECT MAX(entry_id) AS m FROM readings WHERE station_id = ?').get(st.id).m;
    entryCounter = Math.max(entryCounter, maxEntry ?? 0);
    if (!maxEntry) seedHistory(st.id);
    // Fill the time the server was stopped, as a back-filled batch.
    const last = db.prepare('SELECT MAX(ts) AS ts FROM readings WHERE station_id = ?').get(st.id).ts;
    const step = config.simulator.intervalSeconds;
    const missed = [];
    for (let ts = last + step; ts < now() - step / 2 && missed.length < 2000; ts += step) missed.push(record(ts, {}));
    if (missed.length) processNew(st.id, missed);
    emit(st.id);
    setInterval(() => emit(st.id), step * 1000);
  }
  console.log(`[simulator] new record every ${config.simulator.intervalSeconds}s`);
}

/** Demo controls (admin only), used from the Settings page. */
export function simulatorAction(action) {
  const st = listStations()[0];
  switch (action) {
    case 'pause':
      scenario.paused = true;
      scenario.pausedAt = now();
      break;
    case 'resume': {
      // Upload the readings "stored on the device" while paused as one late batch
      const step = config.simulator.intervalSeconds;
      const recs = [];
      if (scenario.pausedAt) for (let ts = scenario.pausedAt + step; ts < now(); ts += step) recs.push(record(ts, scenario));
      scenario.paused = false;
      scenario.pausedAt = null;
      lastLiveTs = Math.max(now(), lastLiveTs + 1);
      recs.push(record(lastLiveTs, scenario));
      processNew(st.id, recs);
      break;
    }
    case 'surge-on': {
      // Push the level clearly above the configured high-water threshold
      const limit = st.thresholds.high_water_cm ?? 250;
      const base = sample(now()).water_level;
      scenario.surge = Math.max(25, Math.round(limit - base + 12));
      emit(st.id);
      break;
    }
    case 'surge-off': scenario.surge = 0; emit(st.id); break;
    case 'battery-low': scenario.batteryLow = true; emit(st.id); break;
    case 'battery-ok': scenario.batteryLow = false; emit(st.id); break;
    case 'quality-poor': scenario.poorQuality = true; emit(st.id); break;
    case 'quality-ok': scenario.poorQuality = false; emit(st.id); break;
    case 'emit': scenario.paused = false; emit(st.id); break;
    default: throw new Error('Unknown simulator action');
  }
  broadcast('simulator', simulatorState());
  return simulatorState();
}

export const simulatorState = () => ({ ...scenario });
