'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, setToken, type QrLoginStart } from './api';

export type QrStatus = 'loading' | 'pending' | 'confirmed' | 'expired' | 'error';

const POLL_MS = 2000;

/**
 * Luồng đăng nhập QR:
 *  1. POST /api/auth/qr/start  -> link t.me/<bot>?start=login_<token> để vẽ QR.
 *  2. Poll POST /api/auth/qr/status mỗi 2s.
 *  3. User quét QR -> mở bot -> /start login_<token> -> webhook xác nhận.
 *  4. Poll nhận session token (chỉ 1 lần) -> lưu -> gọi onLoggedIn().
 */
export function useTelegramQrLogin(onLoggedIn: () => void | Promise<void>, enabled = true) {
  const [status, setStatus] = useState<QrStatus>('loading');
  const [session, setSession] = useState<QrLoginStart | null>(null);
  const [error, setError] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [attempt, setAttempt] = useState(0);

  const onLoggedInRef = useRef(onLoggedIn);
  onLoggedInRef.current = onLoggedIn;

  // Tạo mã mới (lần đầu + khi bấm "Tạo mã mới").
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    setStatus('loading');
    setError('');
    setSession(null);
    setSecondsLeft(0);

    api
      .startQrLogin()
      .then((s) => {
        if (cancelled) return;
        setSession(s);
        setSecondsLeft(Math.max(0, Math.ceil((s.expiresAt - Date.now()) / 1000)));
        setStatus('pending');
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : 'Không tạo được mã QR');
        setStatus('error');
      });

    return () => {
      cancelled = true;
    };
  }, [attempt, enabled]);

  const refresh = useCallback(() => setAttempt((n) => n + 1), []);

  // Đồng hồ đếm ngược + hết hạn.
  useEffect(() => {
    if (!session || status !== 'pending') return;

    const tick = () => {
      const left = Math.max(0, Math.ceil((session.expiresAt - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= 0) setStatus('expired');
    };

    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [session, status]);

  // Poll trạng thái xác nhận từ bot.
  useEffect(() => {
    if (!session || status !== 'pending') return;

    let stopped = false;
    let timer: number | undefined;

    const poll = async () => {
      try {
        const r = await api.qrLoginStatus(session.qrToken);
        if (stopped) return;

        if (r.status === 'confirmed' && r.token) {
          stopped = true;
          setToken(r.token);
          setStatus('confirmed');
          await onLoggedInRef.current();
          return;
        }
        if (r.status === 'expired') {
          setStatus('expired');
          return;
        }
      } catch {
        // Lỗi mạng tạm thời: giữ polling, hết hạn sẽ tự dừng.
      }

      if (!stopped) timer = window.setTimeout(poll, POLL_MS);
    };

    timer = window.setTimeout(poll, 1200);
    return () => {
      stopped = true;
      if (timer) window.clearTimeout(timer);
    };
  }, [session, status]);

  return {
    status,
    error,
    secondsLeft,
    qrUrl: session?.url ?? null,
    botUsername: session?.botUsername,
    refresh,
  };
}
