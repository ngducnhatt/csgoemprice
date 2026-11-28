import type { Env } from './types';

const SESSION_TTL_SEC = 7 * 24 * 60 * 60; // 7 ngày

function toBase64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64url(str: string): Uint8Array {
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  const bin = atob(s + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function hmac(key: Uint8Array | string, data: string): Promise<Uint8Array> {
  const keyData = typeof key === 'string' ? new TextEncoder().encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyData,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, new TextEncoder().encode(data));
  return new Uint8Array(sig);
}

async function sha256(data: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(data)));
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Băm token QR trước khi lưu/so sánh (không lưu token gốc trong D1). */
export async function sha256Hex(data: string): Promise<string> {
  return toHex(await sha256(data));
}

/**
 * Xác thực Telegram Login Widget.
 * secret_key = SHA256(bot_token); hash = hex(HMAC_SHA256(secret_key, data_check_string)).
 */
export async function verifyTelegramLogin(
  data: Record<string, string>,
  botToken: string,
): Promise<{ uid: number; username?: string } | null> {
  const hash = data.hash;
  if (!hash) return null;
  const uid = parseInt(data.id ?? '', 10);
  if (!Number.isFinite(uid)) return null;

  const authDate = parseInt(data.auth_date ?? '0', 10);
  if (authDate && Date.now() / 1000 - authDate > 86400) return null; // chống replay, quá 24h

  const keys = Object.keys(data)
    .filter((k) => k !== 'hash')
    .sort();
  const check = keys.map((k) => `${k}=${data[k]}`).join('\n');

  const secretKey = await sha256(botToken);
  const sig = await hmac(secretKey, check);
  return toHex(sig) === hash ? { uid, username: data.username } : null;
}

/** Token ngẫu nhiên dạng hex, dùng cho QR login (mỗi token chỉ dùng 1 lần). */
export function randomToken(bytes = 16): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function sessionSecret(env: Env): string {
  return env.SESSION_SECRET || env.TELEGRAM_BOT_TOKEN;
}

export async function signSession(uid: number, secret: string, ttlSec = SESSION_TTL_SEC): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const payload = `${uid}.${exp}`;
  const sig = await hmac(secret, payload);
  return `${payload}.${toBase64url(sig)}`;
}

export async function verifySession(token: string, secret: string): Promise<number | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [uidStr, expStr, sigB64] = parts;
  const payload = `${uidStr}.${expStr}`;
  const sig = await hmac(secret, payload);
  if (toBase64url(sig) !== sigB64) return null;
  const exp = parseInt(expStr, 10);
  if (!Number.isFinite(exp) || Date.now() / 1000 > exp) return null;
  const uid = parseInt(uidStr, 10);
  return Number.isFinite(uid) ? uid : null;
}

// giữ export để tránh cảnh báo unused (có thể dùng sau cho token khác)
export { fromBase64url };
