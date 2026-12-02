import type { Env } from './types';

const SESSION_TTL_SEC = 7 * 24 * 60 * 60; // 7 ngày

function toBase64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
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

export function sessionSecret(env: Env): string {
  const secret = env.SESSION_SECRET;
  if (!secret) {
    throw new Error('SESSION_SECRET environment variable is required');
  }
  return secret;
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

