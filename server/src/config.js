import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
export const SERVER_ROOT = path.resolve(here, '..');
export const REPO_ROOT = path.resolve(SERVER_ROOT, '..');

// Settings come from the repo-level .env (see .env.example)
dotenv.config({ path: path.join(REPO_ROOT, '.env'), quiet: true });

const num = (v, d) => (v === undefined || v === '' || Number.isNaN(Number(v)) ? d : Number(v));

function readJson(file) {
  const raw = JSON.parse(fs.readFileSync(path.join(SERVER_ROOT, 'config', file), 'utf8'));
  delete raw._comment;
  return raw;
}

export const config = {
  port: num(process.env.PORT, 8080),
  dataSource: (process.env.DATA_SOURCE || 'thingspeak').toLowerCase(), // thingspeak | simulator
  dbFile: process.env.DB_FILE || path.join(SERVER_ROOT, 'data', 'tide.db'),

  thingspeak: {
    baseUrl: process.env.THINGSPEAK_BASE_URL || 'https://api.thingspeak.com',
    channelId: process.env.THINGSPEAK_CHANNEL_ID || '',
    readKey: process.env.THINGSPEAK_READ_KEY || '',
    pollSeconds: Math.max(20, num(process.env.POLL_INTERVAL_SECONDS, 60)),
    reconcileMinutes: num(process.env.RECONCILE_INTERVAL_MINUTES, 60),
    initialSyncDays: num(process.env.INITIAL_SYNC_DAYS, 30),
  },

  simulator: {
    intervalSeconds: num(process.env.SIM_INTERVAL_SECONDS, 600),
    historyDays: num(process.env.SIM_HISTORY_DAYS, 30),
  },

  mapboxToken: process.env.MAPBOX_TOKEN || '',
  appName: process.env.APP_NAME || 'Tide Command',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  authSecret: process.env.AUTH_SECRET || '',
  publicView: (process.env.PUBLIC_VIEW || 'true').toLowerCase() !== 'false',
  expectedIntervalMinutes: num(process.env.EXPECTED_INTERVAL_MINUTES, 10),

  defaultStation: {
    name: process.env.STATION_NAME || 'Tide Station 01',
    // Placeholder on the Omani coast (Port Sultan Qaboos, Muttrah). Replace when the site is fixed.
    lat: num(process.env.STATION_LAT, 23.6263),
    lng: num(process.env.STATION_LNG, 58.5664),
  },

  fieldMap: readJson('fields.json'),
  statusCodes: readJson('status-codes.json'),
};

export const METRICS = [
  'water_level', 'air_temp', 'air_pressure', 'humidity',
  'battery', 'valid_samples', 'status_code', 'signal',
];
