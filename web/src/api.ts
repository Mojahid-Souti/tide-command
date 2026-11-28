export type Reading = {
  ts: number; entry_id?: number; water_level: number | null; air_temp: number | null; air_pressure: number | null;
  humidity: number | null; battery: number | null; valid_samples: number | null; status_code: number | null;
  signal: number | null; backfilled?: number;
};
export type Thresholds = {
  placeholder?: boolean; high_water_cm: number | null; critical_water_cm: number | null; water_hysteresis_cm: number | null;
  low_battery_v: number | null; battery_hysteresis_v: number | null; offline_timeout_min: number; rate_of_rise_cm_h: number | null;
  min_repeat_minutes: number | null; poor_quality_samples: number | null;
};
export type FieldMap = Record<string, { field: number; label: string; unit: string }>;
export type Station = {
  id: number; name: string; lat: number; lng: number; source: string;
  status: 'online' | 'offline' | 'warning' | 'unknown'; last_seen: number | null; latest: Reading | null;
  active_alerts: { type: string; severity: string }[]; thresholds: Thresholds; field_map: FieldMap;
};
export type Alert = {
  id: number; station_id: number; type: string; severity: 'info' | 'warning' | 'critical';
  status: 'active' | 'acknowledged' | 'resolved'; started_at: number; trigger_value: number | null; threshold: number | null;
  peak_value: number | null; last_value: number | null; acknowledged_at: number | null; acknowledged_by: string | null; resolved_at: number | null;
};
export type EventItem = { id: number; station_id: number; type: string; ts: number; details: any };
export type Health = {
  received: number; expected: number; completeness: number; target: number; avg_valid_samples: number | null;
  poor_quality: number; backfilled: number; last_ts: number | null; seconds_since_last: number | null; total_records: number;
  water_24h: { min: number | null; max: number | null; mean: number | null };
  slots: { ts: number; s: 'ok' | 'late' | 'missing' | 'pending'; v: number | null }[];
  offline_periods_7d: { start: number; end: number | null; duration_min: number; ongoing: boolean }[];
};
export type AppConfig = {
  app_name: string; mapbox_token: string; public_view: boolean; data_source: string; display_timezone: string; theme_accent?: string;
  expected_interval_min: number; status_codes: Record<string, { label: string; level: string }>; metrics: string[];
};

let token = localStorage.getItem('tc_token') || '';
export const setToken = (t: string) => {
  token = t;
  if (t) localStorage.setItem('tc_token', t);
  else localStorage.removeItem('tc_token');
};
export const getToken = () => token;

export async function api<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(init.headers as any) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (init.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const res = await fetch(`/api${path}`, { ...init, headers });
  const isJson = res.headers.get('content-type')?.includes('json');
  const body = isJson ? await res.json() : await res.text();
  if (!res.ok) throw Object.assign(new Error((body as any)?.error || res.statusText), { status: res.status });
  return body as T;
}
