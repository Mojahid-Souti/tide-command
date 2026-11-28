/**
 * Writes fake records to a TEST ThingSpeak channel (spec section 10) so the real ThingSpeak
 * path can be tested before the station is online. It sends:
 *   1. ~2 days of 10-minute records with a 3-hour hole, one high-water value and one low-battery value
 *   2. 16 s later, the readings of that hole as a separate "back-filled" bulk update
 * Usage: set THINGSPEAK_CHANNEL_ID and THINGSPEAK_WRITE_KEY in .env, then `npm run seed:thingspeak`.
 * Do not run this against the real station channel.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
dotenv.config({ path: path.join(root, '.env'), quiet: true });

const channel = process.env.THINGSPEAK_CHANNEL_ID;
const key = process.env.THINGSPEAK_WRITE_KEY;
const base = process.env.THINGSPEAK_BASE_URL || 'https://api.thingspeak.com';
if (!channel || !key) {
  console.error('Set THINGSPEAK_CHANNEL_ID and THINGSPEAK_WRITE_KEY in .env first.');
  process.exit(1);
}

const H = 3600;
const step = 600;
const rnd = (a, b) => a + Math.random() * (b - a);
const fmt = (ts) => new Date(ts * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' +0000';

function rec(ts, { surge = 0, lowBat = false } = {}) {
  const t = ts / H;
  const level = 170 + 50 * Math.sin((2 * Math.PI * t) / 12.42) + 15 * Math.sin((2 * Math.PI * t) / 12) + surge + rnd(-1.5, 1.5);
  const sun = Math.max(0, Math.sin(((((t + 4) % 24) - 6) / 12) * Math.PI));
  return {
    created_at: fmt(ts),
    field1: level.toFixed(1),
    field2: (25 + 6 * sun + rnd(-0.4, 0.4)).toFixed(1),
    field3: (1011 + rnd(-1.5, 1.5)).toFixed(1),
    field4: Math.round(72 - 22 * sun + rnd(-3, 3)),
    field5: (lowBat ? rnd(11.4, 11.6) : 12.4 + 0.5 * sun).toFixed(2),
    field6: Math.random() < 0.9 ? 10 : Math.floor(rnd(6, 10)),
    field7: 0,
    field8: Math.round(rnd(-84, -68)),
  };
}

async function bulk(updates) {
  const res = await fetch(`${base}/channels/${channel}/bulk_update.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ write_api_key: key, updates }),
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${body}`);
  return body;
}

const end = Math.floor(Date.now() / 1000 / step) * step;
const start = end - 2 * 24 * H;
const holeFrom = end - 9 * H;
const holeTo = end - 6 * H;
const main = [];
const hole = [];
for (let ts = start; ts <= end; ts += step) {
  const age = (end - ts) / H;
  const opts = { surge: age > 30 && age < 31 ? 120 : 0, lowBat: age > 20 && age < 21.5 };
  if (ts > holeFrom && ts < holeTo) hole.push(rec(ts, opts));
  else main.push(rec(ts, opts));
}
// A few empty values to test "no data" handling
main[10].field3 = '';
main[40].field8 = '';

console.log(`Sending ${main.length} records (with a 3 h gap) ...`);
console.log(await bulk(main));
console.log('Waiting 16 s (ThingSpeak rate limit) ...');
await new Promise((r) => setTimeout(r, 16000));
console.log(`Sending ${hole.length} back-filled records for the gap ...`);
console.log(await bulk(hole));
console.log('Done. Start the dashboard with DATA_SOURCE=thingspeak and this channel ID.');
