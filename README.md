# Tide Command

Web command center for the SQU tide monitoring station. It reads the station's ThingSpeak channel, keeps its own copy of every record, raises in-site alerts, and shows everything on a full-screen Mapbox map built for wall screens, laptops, tablets and phones.

AI reports (spec 5.5) are not included in this version.

## Requirements

- Node.js 20 or newer (22 LTS recommended)
- A Mapbox public token (`pk.…`)
- The ThingSpeak channel ID and read key (or use the built-in simulator)

## Quick start (simulator, no station needed)

```bash
cp .env.example .env          # Windows: copy .env.example .env
# edit .env: set MAPBOX_TOKEN and ADMIN_PASSWORD
npm run setup                 # installs server + web dependencies
npm run build                 # builds the frontend
npm start                     # http://localhost:8080
```

With `DATA_SOURCE=simulator` the server creates 30 days of fake history (including a gap, a back-filled batch, a storm surge and a low-battery dip) and adds a new record every 10 minutes. A "Simulated data" badge is shown on the map. Set `SIM_INTERVAL_SECONDS=30` for a faster demo.

In **Settings → Simulator controls** (admin) you can stop uploads, push the water level over the threshold, drain the battery, and resume with a back-filled batch. That covers acceptance tests 1, 3, 4 and 5.

### Development mode

```bash
npm run dev    # API on :8080 + Vite on :5173 with hot reload
```

Open http://localhost:5173.

## Connect the real station

In `.env`:

```
DATA_SOURCE=thingspeak
THINGSPEAK_CHANNEL_ID=xxxxxxx
THINGSPEAK_READ_KEY=xxxxxxxxxxxxxxxx
```

Restart. On the first run the server pulls the last 30 days (`INITIAL_SYNC_DAYS`), then polls every 60 s. Data from the simulator stays in the database, so delete `server/data/tide.db` before switching to the real channel for a clean start.

How ingestion works:

- `created_at` from ThingSpeak is always the measurement time, never the fetch time.
- Each poll reads the last 100 entries (not just the newest one), and every hour it re-reads the last 3 days, so back-filled batches are never missed.
- Inserts are unique on station + timestamp and station + entry ID, so polling twice never creates duplicates.
- Empty fields are stored as null and shown as "No data".
- Everything is stored in UTC and shown in Asia/Muscat (UTC+4) by default.

### Test with a test channel (spec section 10)

Create a test channel with 8 fields, put its ID and **write** key in `.env` (`THINGSPEAK_CHANNEL_ID`, `THINGSPEAK_WRITE_KEY`) and run:

```bash
npm run seed:thingspeak
```

It uploads 2 days of records with a 3-hour gap, a high-water value, a low-battery value and two empty fields, then uploads the gap 16 s later as a back-filled batch. Never run it against the real station channel.

### Point to a different channel

Either change `THINGSPEAK_CHANNEL_ID` / `THINGSPEAK_READ_KEY` in `.env`, or change them in **Settings → ThingSpeak** (saved in the database, takes priority over `.env`). Delete `server/data/tide.db` first if you do not want to keep the old channel's records.

## Configuration

| Where | What |
|---|---|
| `.env` | Data source, ThingSpeak keys, Mapbox token, admin password, port, public view |
| `server/config/fields.json` | Default field mapping (field1 to field8). Can also be changed in Settings. |
| `server/config/status-codes.json` | Status code table for field 7 (still TBD by the team). Unknown codes show the raw number. |
| Settings page (admin) | Station name and coordinates, channel, field mapping, all alert thresholds, display time zone |

The alert thresholds start as **placeholders** (high water 250 cm, low battery 11.8 V, offline timeout 30 min) and are marked as such on the Settings page until someone saves real values.

### Alerts

- High water, low battery, station silent. Optional: critical water level and rate of rise (simple threshold on the observed rise over the last hour, no prediction).
- One alert per event. Hysteresis margins stop values near the threshold from flapping, and there is a minimum time between repeats.
- Alerts are evaluated by the server on every new record (including back-filled ones, using their true time). The station-silent check runs every 30 s on the server, so nothing depends on a browser being open.
- Statuses: active → acknowledged (admin) → resolved (automatic when the condition clears).
- In-site only: bell with count, toast when an alert opens or resolves, and the Alerts page.

### Access

`PUBLIC_VIEW=true` (default) lets anyone with the link see the dashboard read-only. Settings and acknowledging alerts need the admin password. Set `PUBLIC_VIEW=false` to require a login for viewing too (`VIEWER_PASSWORD` gives read-only access).

If `ADMIN_PASSWORD` is empty, a temporary password is printed in the server log on each start.

## Using it on big screens

- The map is the main view. The left Operations panel is collapsed by default; click the panel icon or press `[` to open it. Your choice is remembered per screen.
- Press `F` (or the expand icon) for fullscreen wall mode.
- All sizes are in `rem` and the root font size scales with the screen width, so a 4K TV shows the same layout as a laptop, only larger.
- Map styles: satellite night (default), dark, standard night. The 3D tilt button toggles terrain view.
- Arabic / English switch in the top bar. Arabic uses a full right-to-left layout.

## Deploy

The server serves the built frontend and the API from one port, so one Node process is all you need.

**Docker (any VPS):**

```bash
cp .env.example .env   # fill it in
docker compose up -d --build
```

Data is kept in the `tide-data` volume.

**Without Docker:** `npm run setup && npm run build`, then keep `npm start` running with pm2 or systemd. Put Nginx or Caddy in front for HTTPS. If you use Nginx, turn off buffering for `/api/stream` (Server-Sent Events):

```nginx
location /api/stream { proxy_pass http://127.0.0.1:8080; proxy_buffering off; proxy_read_timeout 1h; }
location / { proxy_pass http://127.0.0.1:8080; }
```

In the Mapbox account, restrict the token to the production domain.

## Project structure

```
server/            Node.js + Express + SQLite (better-sqlite3)
  src/poller.js    ThingSpeak polling, back-fill catch-up, back-off on errors
  src/ingest.js    idempotent insert + field mapping
  src/alerts.js    alert engine (hysteresis, cooldown, offline watchdog)
  src/health.js    completeness, data quality, 24 h coverage slots
  src/simulator.js demo data source
  src/api.js       REST API, CSV export, settings
  scripts/seed-thingspeak.js
web/               React + Vite + TypeScript, Mapbox GL, ECharts, Lucide icons
  src/components/  map, top bar, operations panel, dock widgets
  src/pages/       station, alerts, data, settings
```

API (all under `/api`): `stations`, `stations/:id/latest`, `stations/:id/readings?from&to`, `stations/:id/health`, `stations/:id/export.csv?from&to`, `alerts`, `alerts/:id/ack`, `events`, `settings`, `stream` (SSE).

## Not in this version

- AI daily/weekly reports (spec 5.5)
- Tide prediction of any kind (out of scope by design)
- E-mail, SMS or messaging notifications
