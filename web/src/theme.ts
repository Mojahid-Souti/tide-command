import { useSyncExternalStore } from 'react';

/**
 * Accent color handling. The accent is one admin setting (theme_accent); every
 * variant is derived from it here and written to CSS variables on <html>.
 * ECharts and Mapbox paint cannot read CSS variables, so they call getAccent()
 * and subscribe with useAccent() to re-render when it changes.
 */

export const DEFAULT_ACCENT = '#c5ef6a';
export const ACCENT_PRESETS = [
  { key: 'lime', hex: '#c5ef6a' },
  { key: 'cyan', hex: '#5ee7f0' },
  { key: 'teal', hex: '#3ddc97' },
  { key: 'sky', hex: '#7cc4ff' },
  { key: 'amber', hex: '#f3b74f' },
  { key: 'violet', hex: '#b69cff' },
] as const;

const INK_DARK = '#10140a';
const INK_LIGHT = '#ffffff';

export const isHex = (v: unknown): v is string => typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v);

type RGB = [number, number, number];
const toRgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
const toHex = (rgb: RGB) => '#' + rgb.map((c) => Math.round(Math.max(0, Math.min(255, c))).toString(16).padStart(2, '0')).join('');

function rgbToHsl([r, g, b]: RGB): RGB {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}
function hslToRgb([h, s, l]: RGB): RGB {
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [f(h + 1 / 3) * 255, f(h) * 255, f(h - 1 / 3) * 255];
}
/** Shift HSL lightness by `delta` (0..1 scale, e.g. -0.15 = 15 points darker). */
function shade(hex: string, delta: number) {
  const [h, s, l] = rgbToHsl(toRgb(hex));
  return toHex(hslToRgb([h, s, Math.max(0, Math.min(1, l + delta))]));
}

/** WCAG relative luminance. */
function luminance(hex: string) {
  const [r, g, b] = toRgb(hex).map((c) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
const contrast = (a: string, b: string) => {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
/** Text color for content placed on the accent (primary buttons, core of the marker). */
export const inkFor = (hex: string) => (contrast(hex, INK_DARK) >= contrast(hex, INK_LIGHT) ? INK_DARK : INK_LIGHT);

export function accentVariants(hex: string) {
  const base = isHex(hex) ? hex.toLowerCase() : DEFAULT_ACCENT;
  const rgb = toRgb(base);
  return {
    accent: base,
    accent2: shade(base, -0.15),
    hover: shade(base, 0.1),
    rgb: rgb.join(', '),
    glow: `rgba(${rgb.join(', ')}, 0.35)`,
    ink: inkFor(base),
  };
}

let current = DEFAULT_ACCENT;
const listeners = new Set<() => void>();

/** Write the accent and its variants to <html>, and notify charts and the map. */
export function applyAccent(hex: string) {
  const v = accentVariants(hex);
  const root = document.documentElement.style;
  root.setProperty('--accent', v.accent);
  root.setProperty('--accent-2', v.accent2);
  root.setProperty('--accent-hover', v.hover);
  root.setProperty('--accent-rgb', v.rgb);
  root.setProperty('--accent-glow', v.glow);
  root.setProperty('--accent-ink', v.ink);
  if (v.accent !== current) {
    current = v.accent;
    listeners.forEach((l) => l());
  }
}

export const getAccent = () => current;
export const accentRgba = (alpha: number) => `rgba(${toRgb(current).join(',')},${alpha})`;

/** Current accent hex; components re-render when it changes. */
export function useAccent() {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
    getAccent,
  );
}
