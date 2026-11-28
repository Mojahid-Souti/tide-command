import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import {
  Plus, Minus, Crosshair, Compass, Layers, Mountain, Maximize2, Minimize2, Waves, X, ArrowRight, Clock,
  BatteryMedium, Signal, MapPinOff, Check, ArrowUpRight, ArrowDownRight, ArrowRight as Flat,
} from 'lucide-react';
import { useApp } from '../store';
import { fmtAgo, fmtNum, fmtTime, tzOffsetLabel } from '../format';
import type { Station } from '../api';
import { getAccent, useAccent } from '../theme';

type StyleKey = 'sat' | 'dark' | 'standard';
const STYLES: Record<StyleKey, string> = {
  sat: 'mapbox://styles/mapbox/satellite-streets-v12',
  dark: 'mapbox://styles/mapbox/dark-v11',
  standard: 'mapbox://styles/mapbox/standard',
};

// Marker geometry in CSS pixels. Fixed px (not rem) so the pin keeps the same
// size on every screen; keep in sync with .stn-* in styles.css.
const CORE_PX = 26;          // diameter of the solid core
const ARROW_PX = 9;          // how far the popup arrow tip sticks out below the card
const POPUP_GAP_PX = 6;      // space between arrow tip and the core

/** Zone paint; emissive strength keeps it visible under the Standard style's night light preset. */
const zonePaint = (accent: string) => ({
  fill: { 'fill-color': accent, 'fill-opacity': 0.05, 'fill-emissive-strength': 1 },
  line: { 'line-color': accent, 'line-width': 1.2, 'line-dasharray': [3, 2.5], 'line-opacity': 0.7, 'line-emissive-strength': 1 },
});

function circle(lng: number, lat: number, radiusM: number, steps = 72) {
  const coords: [number, number][] = [];
  const dLat = radiusM / 111320;
  const dLng = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    coords.push([lng + dLng * Math.cos(a), lat + dLat * Math.sin(a)]);
  }
  return { type: 'Feature' as const, properties: {}, geometry: { type: 'Polygon' as const, coordinates: [coords] } };
}

export function MapView({ opsOpen, trend }: { opsOpen: boolean; trend: number | null }) {
  const { config, station, t, tz, now, lang, go, route } = useApp();
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<mapboxgl.Map | null>(null);
  const markerEl = useMemo(() => document.createElement('div'), []);
  const labelEl = useMemo(() => document.createElement('div'), []);
  const popupEl = useMemo(() => document.createElement('div'), []);
  const markers = useRef<{ m?: mapboxgl.Marker; l?: mapboxgl.Marker; p?: mapboxgl.Marker }>({});
  const [styleKey, setStyleKey] = useState<StyleKey>((localStorage.getItem('tc_style') as StyleKey) || 'sat');
  const [menu, setMenu] = useState(false);
  const [popup, setPopup] = useState(false);
  const [bearing, setBearing] = useState(0);
  const [pitched, setPitched] = useState(true);
  const [ready, setReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [fs, setFs] = useState(!!document.fullscreenElement);
  const accent = useAccent();
  const token = config?.mapbox_token;
  const pos = station ? [station.lng, station.lat] as [number, number] : null;

  // Create the map once the token and station position are known
  useEffect(() => {
    if (!token || !pos || map.current) return;
    mapboxgl.accessToken = token;
    const small = window.innerWidth < 760;
    let m: mapboxgl.Map;
    try {
      m = new mapboxgl.Map({
        container: el.current!,
        style: STYLES[styleKey],
        center: small ? pos : [pos[0] + 0.012, pos[1] - 0.004],
        zoom: small ? 12.6 : 13.4,
        pitch: 48,
        bearing: -18,
        attributionControl: false,
        logoPosition: 'bottom-right',
        antialias: true,
      });
    } catch (e: any) {
      setMapError(e?.message || 'WebGL is not available');
      return;
    }
    m.addControl(new mapboxgl.AttributionControl({ compact: true }), 'bottom-right');
    m.on('rotate', () => setBearing(m.getBearing()));
    m.on('pitch', () => setPitched(m.getPitch() > 10));
    m.on('error', (e: any) => { if (e?.error?.status === 401) setMapError('Mapbox rejected the token (401).'); });
    m.on('load', () => setReady(true));
    m.on('click', () => setPopup(false));
    map.current = m;
    return () => {
      markers.current = {};
      setReady(false);
      m.remove();
      map.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, !!pos]);

  // Style tweaks + overlay layers; re-applied after every style switch
  useEffect(() => {
    const m = map.current;
    if (!m || !pos) return;
    const apply = () => {
      if (styleKey === 'standard') {
        try { m.setConfigProperty('basemap', 'lightPreset', 'night'); } catch { /* older styles */ }
      } else {
        for (const layer of m.getStyle().layers || []) {
          if (layer.type === 'raster') {
            m.setPaintProperty(layer.id, 'raster-brightness-max', 0.52);
            m.setPaintProperty(layer.id, 'raster-saturation', -0.35);
            m.setPaintProperty(layer.id, 'raster-contrast', 0.12);
          }
        }
        if (!m.getSource('dem')) m.addSource('dem', { type: 'raster-dem', url: 'mapbox://mapbox.mapbox-terrain-dem-v1', tileSize: 512, maxzoom: 14 });
        m.setTerrain({ source: 'dem', exaggeration: 1.25 });
        m.setFog({ color: 'rgb(9,11,10)', 'high-color': 'rgb(18,26,24)', 'horizon-blend': 0.06, 'space-color': 'rgb(5,7,6)', 'star-intensity': 0.15 } as any);
      }
      // 450 m monitoring zone. Fill and line layers are draped on the terrain, so the ring
      // stays on the ground under the station at any pitch (it reads as an ellipse when tilted).
      const data = circle(pos[0], pos[1], 450, 128);
      const paint = zonePaint(getAccent());
      if (m.getSource('zone')) (m.getSource('zone') as mapboxgl.GeoJSONSource).setData(data);
      else m.addSource('zone', { type: 'geojson', data });
      if (!m.getLayer('zone-fill')) m.addLayer({ id: 'zone-fill', type: 'fill', source: 'zone', paint: paint.fill });
      if (!m.getLayer('zone-line')) m.addLayer({ id: 'zone-line', type: 'line', source: 'zone', layout: { 'line-join': 'round' }, paint: paint.line as any });
    };
    if (m.isStyleLoaded()) apply();
    m.on('style.load', apply);
    return () => { m.off('style.load', apply); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, styleKey, pos?.[0], pos?.[1]]);

  // Recolor the zone when the accent changes
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const paint = zonePaint(accent);
    if (m.getLayer('zone-fill')) m.setPaintProperty('zone-fill', 'fill-color', paint.fill['fill-color']);
    if (m.getLayer('zone-line')) m.setPaintProperty('zone-line', 'line-color', paint.line['line-color']);
  }, [accent, ready]);

  // Markers (React content rendered through portals). All three share the station
  // coordinate; the marker and callout wrappers are 0x0 boxes anchored at their center,
  // so their children can position themselves relative to the exact point.
  useEffect(() => {
    const m = map.current;
    if (!m || !pos) return;
    if (!markers.current.m) {
      markerEl.className = 'stn-anchor';
      labelEl.className = 'stn-anchor stn-anchor-callout';
      markers.current.m = new mapboxgl.Marker({ element: markerEl, anchor: 'center' }).setLngLat(pos).addTo(m);
      markers.current.l = new mapboxgl.Marker({ element: labelEl, anchor: 'center' }).setLngLat(pos).addTo(m);
      // Popup: bottom-center of the card sits above the core, arrow tip pointing at it
      markers.current.p = new mapboxgl.Marker({ element: popupEl, anchor: 'bottom', offset: [0, -(CORE_PX / 2 + POPUP_GAP_PX + ARROW_PX)] }).setLngLat(pos);
    } else {
      markers.current.m.setLngLat(pos);
      markers.current.l!.setLngLat(pos);
      markers.current.p!.setLngLat(pos);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, pos?.[0], pos?.[1]]);

  useEffect(() => {
    const m = map.current;
    const p = markers.current.p;
    if (!m || !p) return;
    if (popup) p.addTo(m); else p.remove();
  }, [popup, ready]);

  useEffect(() => {
    const onFs = () => setFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  const chooseStyle = (k: StyleKey) => {
    setMenu(false);
    if (k === styleKey) return;
    localStorage.setItem('tc_style', k);
    setStyleKey(k);
    map.current?.setStyle(STYLES[k]);
  };
  const recenter = () => map.current?.flyTo({ center: pos!, zoom: 14.2, pitch: pitched ? 48 : 0, duration: 1600, essential: true });
  const togglePitch = () => map.current?.easeTo({ pitch: pitched ? 0 : 55, duration: 900 });
  const toggleFs = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.());

  const status = station?.status || 'unknown';
  const L = station?.latest;

  return (
    <>
      <div className="map-layer">
        {token && !mapError ? <div ref={el} style={{ position: 'absolute', inset: 0 }} /> : <div className="map-fallback" />}
      </div>
      <div className="map-vignette" />
      {(!token || mapError) && config && (
        <div className="map-notice glass">
          <MapPinOff size={28} className="warn" />
          <h3>{mapError ? 'Map unavailable' : t('map_token_missing')}</h3>
          <p>{mapError || t('map_token_text')}</p>
        </div>
      )}

      {station && createPortal(<StationMarker status={status} name={station.name} onClick={() => setPopup((v) => !v)} />, markerEl)}
      {station && createPortal(<StationCallout name={station.name} level={L?.water_level} hidden={popup} />, labelEl)}
      {station && createPortal(
        <StationPopup station={station} trend={trend} onClose={() => setPopup(false)} onOpen={() => { setPopup(false); go('station'); }} />,
        popupEl)}

      {/* Controls only on the map route: they sit outside .hud, so they would otherwise draw over the pages */}
      {token && !mapError && route === 'map' && (
        <div className={`map-ctrls ${opsOpen ? 'ops-open' : ''}`}>
          <div className="ctrl-group glass">
            <button className="icon-btn" onClick={() => map.current?.zoomIn()} title={t('zoom_in')} aria-label={t('zoom_in')}><Plus /></button>
            <span className="div" />
            <button className="icon-btn" onClick={() => map.current?.zoomOut()} title={t('zoom_out')} aria-label={t('zoom_out')}><Minus /></button>
          </div>
          <div className="ctrl-group glass">
            <button className="icon-btn" onClick={recenter} title={t('recenter')} aria-label={t('recenter')}><Crosshair /></button>
          </div>
          <div className="ctrl-group glass">
            <button className="icon-btn" onClick={() => map.current?.resetNorthPitch({ duration: 800 })} title={t('reset_north')} aria-label={t('reset_north')}>
              <Compass style={{ transform: `rotate(${-bearing - 45}deg)`, transition: 'transform .1s' }} />
            </button>
          </div>
          <div className="ctrl-group glass">
            <button className={`icon-btn ${pitched ? 'on' : ''}`} onClick={togglePitch} title={t('tilt')} aria-label={t('tilt')}><Mountain /></button>
          </div>
          <div className="ctrl-group glass" style={{ position: 'relative' }}>
            <button className="icon-btn" onClick={() => setMenu((v) => !v)} title={t('map_style')} aria-label={t('map_style')}><Layers /></button>
            {menu && (
              <div className="style-menu glass glass-strong">
                {(['sat', 'dark', 'standard'] as StyleKey[]).map((k) => (
                  <button key={k} className={k === styleKey ? 'on' : ''} onClick={() => chooseStyle(k)}>
                    {t(k === 'sat' ? 'style_sat' : k === 'dark' ? 'style_dark' : 'style_standard')}
                    {k === styleKey && <Check />}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="ctrl-group glass hide-sm">
            <button className="icon-btn" onClick={toggleFs} title={t('fullscreen')} aria-label={t('fullscreen')}>{fs ? <Minimize2 /> : <Maximize2 />}</button>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * Station pin. Every layer is absolutely centered on the wrapper's middle point
 * (left/top 50% + translate(-50%, -50%)); animations only touch the separate `scale`
 * and `opacity` properties, so they never fight the centering transform.
 */
function StationMarker({ status, name, onClick }: { status: string; name?: string; onClick: () => void }) {
  return (
    <div
      className={`stn stn-${status}`} role="button" tabIndex={0} aria-label={name}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } }}
    >
      <span className="stn-glow" />
      {status !== 'offline' && <><span className="stn-ripple" /><span className="stn-ripple stn-ripple-2" /></>}
      <span className="stn-core"><Waves strokeWidth={2.2} /></span>
    </div>
  );
}

/** Compact glass callout tied to the pin by a short leader line. Flips side in RTL. */
function StationCallout({ name, level, hidden }: { name: string; level: number | null | undefined; hidden: boolean }) {
  return (
    <div className={`stn-callout ${hidden ? 'is-hidden' : ''}`} aria-hidden={hidden}>
      <span className="stn-leader" />
      <div className="stn-tag glass">
        <span className="stn-tag-name">{name}</span>
        <b className="num">{fmtNum(level)}<small>cm</small></b>
      </div>
    </div>
  );
}

function StationPopup({ station, trend, onClose, onOpen }: { station: Station; trend: number | null; onClose: () => void; onOpen: () => void }) {
  const { t, tz, now, lang } = useApp();
  const L = station.latest;
  const s = station.status;
  const pillCls = s === 'online' ? 'ok' : s === 'warning' ? 'warn' : s === 'offline' ? 'crit' : '';
  const TrendIcon = trend == null ? null : trend > 1 ? ArrowUpRight : trend < -1 ? ArrowDownRight : Flat;
  return (
    <div className="popup-card glass glass-strong" onClick={(e) => e.stopPropagation()}>
      <div className="popup-head">
        <div>
          <h3>{station.name}</h3>
          <p><Clock size={11} style={{ verticalAlign: '-1px' }} /> {fmtTime(station.last_seen, tz, lang)} {tzOffsetLabel(tz)} · {fmtAgo(station.last_seen, now, t, lang)}</p>
        </div>
        <div style={{ display: 'flex', gap: '0.4rem', alignItems: 'center' }}>
          <span className={`pill ${pillCls}`}><span className={`dot ${s !== 'offline' ? 'live' : ''}`} />{t(s as any)}</span>
          <button className="icon-btn sm ghost" onClick={onClose} aria-label={t('close')}><X /></button>
        </div>
      </div>
      <div className="popup-level">
        <b className="num">{fmtNum(L?.water_level)}</b><span>cm</span>
        {TrendIcon && <em className="muted"><TrendIcon size={13} style={{ verticalAlign: '-2px' }} /> {trend! > 0 ? '+' : ''}{fmtNum(trend)} cm/h</em>}
      </div>
      <div className="popup-grid">
        <div><span><BatteryMedium /> {t('battery')}</span><b className="num">{fmtNum(L?.battery, 2)} V</b></div>
        <div><span><Signal /> {t('signal')}</span><b className="num">{fmtNum(L?.signal, 0)}</b></div>
        <div><span><Waves /> {t('samples')}</span><b className="num">{fmtNum(L?.valid_samples, 0)}/10</b></div>
      </div>
      <button className="btn primary" onClick={onOpen}>{t('open_station')} <ArrowRight className="flip" /></button>
    </div>
  );
}

