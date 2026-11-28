import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { MapPin, Cloud, Columns3, Siren, Monitor, FlaskConical, Save, LogIn, Pause, Play, Waves, BatteryLow, BatteryFull, Send, Check, RotateCcw } from 'lucide-react';
import { useApp } from '../store';
import { api } from '../api';
import { METRIC_KEY } from '../components/common';
import type { Key } from '../i18n';
import { ACCENT_PRESETS, DEFAULT_ACCENT, applyAccent, inkFor, isHex } from '../theme';

const METRICS = ['water_level', 'air_temp', 'air_pressure', 'humidity', 'battery', 'valid_samples', 'status_code', 'signal'];
const TH_KEYS = ['high_water_cm', 'critical_water_cm', 'water_hysteresis_cm', 'low_battery_v', 'battery_hysteresis_v',
  'offline_timeout_min', 'rate_of_rise_cm_h', 'min_repeat_minutes', 'poor_quality_samples'] as const;
const ZONES = ['Asia/Muscat', 'Asia/Dubai', 'Asia/Riyadh', 'UTC', 'Europe/London'];

export function SettingsPage() {
  const { t, user, setShowLogin, refresh, reloadConfig, config } = useApp();
  const [s, setS] = useState<any>(null);
  const [readKey, setReadKey] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sim, setSim] = useState<any>(null);
  const [hexText, setHexText] = useState('');

  const load = () => api('/settings').then((d) => { setS(d); setHexText(d.theme_accent || DEFAULT_ACCENT); }).catch(() => setS(null));

  // Accent: preview live while choosing; on leaving the page, fall back to the saved value
  const savedAccent = useRef(config?.theme_accent || DEFAULT_ACCENT);
  savedAccent.current = config?.theme_accent || DEFAULT_ACCENT;
  const draftAccent: string | undefined = s?.theme_accent;
  useEffect(() => { if (isHex(draftAccent)) applyAccent(draftAccent); }, [draftAccent]);
  useEffect(() => () => applyAccent(savedAccent.current), []);
  const pickAccent = (hex: string) => {
    const v = hex.toLowerCase();
    setS((cur: any) => (cur ? { ...cur, theme_accent: v } : cur));
    setHexText(v);
  };
  const onHexText = (raw: string) => {
    setHexText(raw);
    const v = raw.trim().startsWith('#') ? raw.trim() : `#${raw.trim()}`;
    if (isHex(v)) setS((cur: any) => (cur ? { ...cur, theme_accent: v.toLowerCase() } : cur));
  };
  useEffect(() => {
    if (user?.role === 'admin') {
      load();
      api('/status').then((st) => setSim(st.simulator)).catch(() => {});
    }
  }, [user]);

  if (user?.role !== 'admin') {
    return (
      <>
        <div className="page-head"><div><h1>{t('settings_title')}</h1><p>{t('settings_sub')}</p></div></div>
        <div className="page-body">
          <div className="empty glass" style={{ maxWidth: '30rem', margin: '2rem auto' }}>
            <LogIn />{t('admin_only')}
            <button className="btn primary" onClick={() => setShowLogin(true)}><LogIn /> {t('sign_in')}</button>
          </div>
        </div>
      </>
    );
  }
  if (!s) return <div className="empty">{t('loading')}</div>;

  const st = s.station;
  const set = (patch: any) => setS({ ...s, station: { ...st, ...patch } });
  const setTh = (k: string, v: string) => set({ thresholds: { ...st.thresholds, [k]: v } });
  const setFm = (m: string, patch: any) => set({ field_map: { ...st.field_map, [m]: { ...st.field_map[m], ...patch } } });

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api('/settings', {
        method: 'PUT',
        body: JSON.stringify({
          station: { id: st.id, name: st.name, lat: st.lat, lng: st.lng, channel_id: st.channel_id, read_key: readKey, field_map: st.field_map, thresholds: st.thresholds },
          display_timezone: s.display_timezone,
          theme_accent: s.theme_accent,
        }),
      });
      setReadKey('');
      setMsg({ ok: true, text: t('saved') });
      await reloadConfig();
      await load();
      refresh();
    } catch (e: any) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const simDo = async (a: string) => {
    try { setSim(await api(`/sim/${a}`, { method: 'POST' })); refresh(); } catch (e: any) { setMsg({ ok: false, text: e.message }); }
  };

  return (
    <>
      <div className="page-head">
        <div><h1>{t('settings_title')}</h1><p>{t('settings_sub')}</p></div>
        <div className="page-tools">
          {msg && <span className={msg.ok ? 'pill ok' : 'err'}>{msg.text}</span>}
          <button className="btn primary" onClick={save} disabled={busy}><Save /> {t('save')}</button>
        </div>
      </div>
      <div className="page-body">
        <div className="settings-grid">
          <section className="form-card glass">
            <h3><MapPin /> {t('station')}</h3>
            <div className="field"><label>{t('name')}</label><input className="input" value={st.name} onChange={(e) => set({ name: e.target.value })} /></div>
            <div className="form-row">
              <div className="field"><label>{t('lat')}</label><input className="input num" type="number" step="0.0001" value={st.lat} onChange={(e) => set({ lat: e.target.value })} /></div>
              <div className="field"><label>{t('lng')}</label><input className="input num" type="number" step="0.0001" value={st.lng} onChange={(e) => set({ lng: e.target.value })} /></div>
            </div>
            <div className="note info">{t('placeholder_loc')}: Port Sultan Qaboos, Muttrah (23.6263, 58.5664). Replace with the surveyed site when it is fixed.</div>
          </section>

          <section className="form-card glass">
            <h3><Siren /> {t('thresholds')}</h3>
            {st.thresholds.placeholder && <div className="note">{t('placeholder_note')}</div>}
            <div className="form-row">
              {TH_KEYS.map((k) => (
                <div className="field" key={k}>
                  <label>{t(k as Key)}</label>
                  <input className="input num" type="number" step="any" value={st.thresholds[k] ?? ''} placeholder="—"
                    onChange={(e) => setTh(k, e.target.value)} />
                </div>
              ))}
            </div>
          </section>

          <section className="form-card glass">
            <h3><Cloud /> {t('thingspeak')}</h3>
            <div className="field"><label>{t('channel_id')}</label><input className="input num" value={st.channel_id} onChange={(e) => set({ channel_id: e.target.value })} disabled={s.data_source === 'simulator'} /></div>
            <div className="field">
              <label>{t('read_key')}</label>
              <input className="input" type="password" autoComplete="new-password" value={readKey} onChange={(e) => setReadKey(e.target.value)} placeholder={st.read_key_set ? '••••••••••••' : ''} disabled={s.data_source === 'simulator'} />
              <span className="hint">{st.read_key_set ? t('key_set') : t('key_unset')}</span>
            </div>
            {s.data_source === 'simulator' && <div className="note info">DATA_SOURCE=simulator. Set DATA_SOURCE=thingspeak in .env to read the real channel.</div>}
          </section>

          <section className="form-card glass">
            <h3><Columns3 /> {t('field_mapping')}</h3>
            <div className="fm-row dim"><span>{t('metric')}</span><span>{t('field')}</span><span>{t('unit')}</span></div>
            {METRICS.map((m) => (
              <div className="fm-row" key={m}>
                <span>{t(METRIC_KEY[m])}</span>
                <select className="input" value={st.field_map[m]?.field} onChange={(e) => setFm(m, { field: Number(e.target.value) })}>
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((f) => <option key={f} value={f}>field{f}</option>)}
                </select>
                <input className="input" value={st.field_map[m]?.unit ?? ''} onChange={(e) => setFm(m, { unit: e.target.value })} />
              </div>
            ))}
          </section>

          <section className="form-card glass">
            <h3><Monitor /> {t('display')}</h3>
            <div className="field">
              <label>{t('timezone')}</label>
              <select className="input" value={s.display_timezone} onChange={(e) => setS({ ...s, display_timezone: e.target.value })}>
                {Array.from(new Set([s.display_timezone, ...ZONES])).map((z) => <option key={z} value={z}>{z}</option>)}
              </select>
              <span className="hint">All data is stored in UTC.</span>
            </div>
            <div className="field">
              <label id="accent-label">{t('accent_color')}</label>
              <div className="swatches" role="radiogroup" aria-labelledby="accent-label">
                {ACCENT_PRESETS.map((p) => {
                  const on = s.theme_accent === p.hex;
                  return (
                    <button key={p.key} type="button" role="radio" aria-checked={on} className={`swatch ${on ? 'on' : ''}`}
                      style={{ '--sw': p.hex, color: inkFor(p.hex) } as CSSProperties}
                      title={`${t(('accent_' + p.key) as Key)} ${p.hex}`} aria-label={t(('accent_' + p.key) as Key)}
                      onClick={() => pickAccent(p.hex)}>
                      {on && <Check />}
                    </button>
                  );
                })}
              </div>
              <div className="accent-custom">
                <input type="color" className="color-input" aria-label={t('accent_custom')}
                  value={isHex(s.theme_accent) ? s.theme_accent : DEFAULT_ACCENT} onChange={(e) => pickAccent(e.target.value)} />
                <input className="input num" value={hexText} maxLength={7} spellCheck={false} placeholder={DEFAULT_ACCENT}
                  aria-label={t('accent_custom')} aria-invalid={!isHex(hexText.startsWith('#') ? hexText : `#${hexText}`)}
                  onChange={(e) => onHexText(e.target.value)} onBlur={() => setHexText(s.theme_accent || DEFAULT_ACCENT)} />
                <button type="button" className="link-btn" onClick={() => pickAccent(DEFAULT_ACCENT)} disabled={s.theme_accent === DEFAULT_ACCENT}>
                  <RotateCcw /> {t('accent_reset')}
                </button>
              </div>
              <span className="hint">{t('accent_hint')}</span>
            </div>
          </section>

          {s.data_source === 'simulator' && (
            <section className="form-card glass">
              <h3><FlaskConical /> {t('simulator')}</h3>
              <div className="note info">{t('sim_note')}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                {sim?.paused
                  ? <button className="btn" onClick={() => simDo('resume')}><Play /> {t('sim_resume')}</button>
                  : <button className="btn" onClick={() => simDo('pause')}><Pause /> {t('sim_pause')}</button>}
                {sim?.surge
                  ? <button className="btn" onClick={() => simDo('surge-off')}><Waves /> {t('sim_surge_off')}</button>
                  : <button className="btn" onClick={() => simDo('surge-on')}><Waves /> {t('sim_surge_on')}</button>}
                {sim?.batteryLow
                  ? <button className="btn" onClick={() => simDo('battery-ok')}><BatteryFull /> {t('sim_batt_ok')}</button>
                  : <button className="btn" onClick={() => simDo('battery-low')}><BatteryLow /> {t('sim_batt_low')}</button>}
                <button className="btn" onClick={() => simDo('emit')}><Send /> {t('sim_emit')}</button>
              </div>
            </section>
          )}
        </div>
      </div>
    </>
  );
}
