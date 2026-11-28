import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import compression from 'compression';
import { config, REPO_ROOT } from './config.js';
import { ensureDefaultStation, listStations, updateStation } from './db.js';
import { authMiddleware } from './auth.js';
import { api } from './api.js';
import { startPoller, startWatchdog } from './poller.js';
import { startSimulator } from './simulator.js';

ensureDefaultStation();
for (const st of listStations()) updateStation(st.id, { source: config.dataSource });

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  next();
});
// Do not compress the SSE stream
app.use(compression({ filter: (req, res) => !req.path.endsWith('/stream') && compression.filter(req, res) }));
app.use('/api', authMiddleware, api);

// Serve the built frontend in production
const dist = path.join(REPO_ROOT, 'web', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { maxAge: '1h', index: false }));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.listen(config.port, () => {
  console.log(`[server] ${config.appName} listening on http://localhost:${config.port} (source: ${config.dataSource})`);
  if (!config.mapboxToken) console.warn('[server] MAPBOX_TOKEN is not set. The map will show a setup notice.');
});

if (config.dataSource === 'simulator') startSimulator();
else if (!config.thingspeak.channelId && !listStations()[0]?.channel_id) {
  console.warn('[server] THINGSPEAK_CHANNEL_ID is not set. Set it in .env or switch DATA_SOURCE=simulator.');
  startPoller();
} else startPoller();
startWatchdog();
