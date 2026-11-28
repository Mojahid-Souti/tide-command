import crypto from 'node:crypto';
import { config } from './config.js';

const secret = config.authSecret || crypto.randomBytes(32).toString('hex');
export let adminPassword = config.adminPassword;
if (!adminPassword) {
  adminPassword = crypto.randomBytes(6).toString('base64url');
  console.warn(`[auth] ADMIN_PASSWORD is not set. Temporary admin password for this run: ${adminPassword}`);
}
if (adminPassword === 'change-me') console.warn('[auth] ADMIN_PASSWORD is still "change-me". Change it in .env before hosting.');
const viewerPassword = process.env.VIEWER_PASSWORD || '';

const b64 = (s) => Buffer.from(s).toString('base64url');
const sign = (data) => crypto.createHmac('sha256', secret).update(data).digest('base64url');

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

export function login(password) {
  let role = null;
  if (safeEqual(password, adminPassword)) role = 'admin';
  else if (viewerPassword && safeEqual(password, viewerPassword)) role = 'viewer';
  if (!role) return null;
  const payload = b64(JSON.stringify({ role, exp: Date.now() + 7 * 24 * 3600 * 1000 }));
  return { token: `${payload}.${sign(payload)}`, role };
}

export function verify(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!safeEqual(sig, sign(payload))) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString());
    return data.exp > Date.now() ? data : null;
  } catch {
    return null;
  }
}

export function authMiddleware(req, _res, next) {
  const h = req.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : req.query.token;
  req.user = verify(token);
  next();
}

export const requireViewer = (req, res, next) =>
  config.publicView || req.user ? next() : res.status(401).json({ error: 'Login required' });

export const requireAdmin = (req, res, next) =>
  req.user?.role === 'admin' ? next() : res.status(403).json({ error: 'Admin only' });
