import { config } from './config.js';

/**
 * Minimal ThingSpeak REST client (read channel feed).
 * Docs: https://www.mathworks.com/help/thingspeak/readdata.html
 */
export async function readFeed(channelId, readKey, params = {}) {
  const url = new URL(`${config.thingspeak.baseUrl}/channels/${encodeURIComponent(channelId)}/feeds.json`);
  if (readKey) url.searchParams.set('api_key', readKey);
  for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, String(v));

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) {
      const err = new Error(`ThingSpeak HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    const body = await res.json();
    // ThingSpeak answers "-1" for a wrong key / private channel
    if (body === -1 || !body || !Array.isArray(body.feeds)) {
      const err = new Error('ThingSpeak refused the request (check channel ID and read API key)');
      err.status = 401;
      throw err;
    }
    return body; // { channel: {..., last_entry_id}, feeds: [...] }
  } finally {
    clearTimeout(timer);
  }
}
