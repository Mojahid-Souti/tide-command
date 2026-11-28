import { db, listStations, getStation, logEvent, now } from './db.js';
import { config } from './config.js';
import { readFeed } from './thingspeak.js';
import { fromThingSpeak, processNew } from './ingest.js';
import { checkOnline } from './alerts.js';
import { broadcast } from './sse.js';

// In-memory sync status per station, exposed on /api/status
export const syncState = new Map();

function state(id) {
  if (!syncState.has(id)) syncState.set(id, { last_success: null, last_error: null, failures: 0, next_try: 0, last_reconcile: 0 });
  return syncState.get(id);
}

function credentials(station) {
  return {
    channelId: station.channel_id || config.thingspeak.channelId,
    readKey: station.read_key || config.thingspeak.readKey,
  };
}

async function pollStation(station, { reconcile = false } = {}) {
  const { channelId, readKey } = credentials(station);
  if (!channelId) return;
  const s = state(station.id);
  if (Date.now() < s.next_try) return;

  try {
    const hasData = db.prepare('SELECT 1 FROM readings WHERE station_id = ? LIMIT 1').get(station.id);
    if (!hasData) {
      // First run: pull history so charts and health have something to show.
      const body = await readFeed(channelId, readKey, { days: config.thingspeak.initialSyncDays, results: 8000 });
      const recs = body.feeds.map((f) => fromThingSpeak(f, station.field_map));
      const n = processNew(station.id, recs, { initial: true }).length;
      logEvent(station.id, 'initial_sync', { records: n, days: config.thingspeak.initialSyncDays });
    } else {
      const prevLast = station.last_entry_id ?? 0;
      // Fetch a window of recent entries rather than just the newest one, so a back-filled
      // batch (bulk update with past created_at values) is never missed.
      const body = await readFeed(channelId, readKey, { results: 100 });
      processNew(station.id, body.feeds.map((f) => fromThingSpeak(f, station.field_map)));

      const remoteLast = Number(body.channel?.last_entry_id ?? 0);
      const gap = remoteLast - prevLast;
      if (gap > 100) {
        // Large batch arrived since last poll: fetch enough entries to cover it.
        const big = await readFeed(channelId, readKey, { results: Math.min(8000, gap + 50) });
        processNew(station.id, big.feeds.map((f) => fromThingSpeak(f, station.field_map)));
      }
      if (reconcile) {
        // Periodic safety net: re-read the last 3 days by time range; duplicates are ignored.
        const rec = await readFeed(channelId, readKey, { days: 3, results: 8000 });
        processNew(station.id, rec.feeds.map((f) => fromThingSpeak(f, station.field_map)));
        s.last_reconcile = Date.now();
      }
    }
    if (s.failures > 0) logEvent(station.id, 'sync_recovered', { after_failures: s.failures });
    s.failures = 0;
    s.last_success = now();
    s.next_try = 0;
  } catch (err) {
    s.failures += 1;
    s.last_error = { at: now(), message: err.message };
    // Exponential back-off: 30s, 60s, 120s ... capped at 10 min. 429 starts higher.
    const base = err.status === 429 ? 120 : 30;
    const wait = Math.min(600, base * 2 ** (s.failures - 1));
    s.next_try = Date.now() + wait * 1000;
    if (s.failures === 1) broadcast('event', logEvent(station.id, 'sync_error', { message: err.message }));
    console.error(`[poller] station ${station.id}: ${err.message} (retry in ${wait}s)`);
  }
}

export function startPoller() {
  const tick = async () => {
    for (const st of listStations()) {
      const s = state(st.id);
      const reconcile = Date.now() - s.last_reconcile > config.thingspeak.reconcileMinutes * 60000;
      await pollStation(st, { reconcile });
    }
  };
  tick();
  setInterval(tick, config.thingspeak.pollSeconds * 1000);
  console.log(`[poller] ThingSpeak polling every ${config.thingspeak.pollSeconds}s`);
}

/** Independent of data arrival: detects silent stations. */
export function startWatchdog() {
  setInterval(() => {
    for (const st of listStations()) checkOnline(getStation(st.id));
  }, 30000);
}
