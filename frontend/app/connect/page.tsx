'use client';

import { useCallback, useEffect, useState } from 'react';
import { api, ApiError, setToken } from '../../lib/api';

const BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || '';
const BOT_URL = BOT_USERNAME ? `https://t.me/${BOT_USERNAME}?start=connect` : 'https://t.me';

/**
 * Trang riêng hiện khi username chưa từng /start bot: hướng dẫn mở Telegram
 * và nhấn Start. Telegram không cho bot tự nhắn cho người chưa mở chat, nên
 * deep-link ?start=connect mở thẳng bot kèm nút Start.
 */
export default function ConnectPage() {
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const u = (new URLSearchParams(window.location.search).get('u') ?? '')
      .trim()
      .replace(/^@+/, '');
    if (!u) {
      window.location.replace('/');
      return;
    }
    setUsername(u);
  }, []);

  const check = useCallback(async () => {
    if (!username || busy) return;
    setBusy(true);
    setError('');
    try {
      const r = await api.login(username);
      setToken(r.token);
      window.location.href = '/';
    } catch (e) {
      if (e instanceof ApiError && e.code === 'not_started') {
        setError(
          'Vẫn chưa thấy kết nối. Trong Telegram, hãy mở bot, nhấn nút Start (hoặc gửi /start) rồi quay lại bấm Kiểm tra lại.',
        );
      } else {
        setError(e instanceof Error ? e.message : 'Chưa kết nối được, vui lòng thử lại.');
      }
      setBusy(false);
    }
  }, [username, busy]);

  return (
    <div className="auth-page">
      <div className="login-card connect-screen">
        <span
          className="brand-mark"
          aria-hidden="true"
          style={{ width: 48, height: 48, borderRadius: 14 }}
        />
        <h1 className="screen-title">Kết nối với bot</h1>
        <p className="login-sub">
          Bạn chưa kết nối với bot. Bấm nút bên dưới để mở Telegram, sau đó nhấn <b>Start</b> (hoặc gửi{' '}
          <b>/start</b>) cho bot.
        </p>

        <a className="btn btn-accent btn-block connect-cta" href={BOT_URL} target="_blank" rel="noreferrer">
          <TelegramIcon />
          Mở Telegram &amp; nhấn Start
        </a>

        <button
          type="button"
          className="btn btn-ghost btn-block connect-cta"
          onClick={() => void check()}
          disabled={busy || !username}
        >
          {busy ? 'Đang kiểm tra…' : 'Tôi đã nhấn Start — Kiểm tra lại'}
        </button>

        {error && (
          <p className="login-error" role="alert">
            {error}
          </p>
        )}

        <p className="login-hint">
          {username && (
            <>
              Đang kết nối cho <b>@{username}</b> ·{' '}
            </>
          )}
          <a href="/">Đổi username</a>
        </p>
      </div>
    </div>
  );
}

function TelegramIcon() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" aria-hidden="true">
      <path
        d="M21 4.2 2.9 11.1c-.9.35-.87 1.63.05 1.93l4.4 1.42 1.7 5.06c.25.75 1.2.93 1.73.34l2.4-2.68 4.45 3.27c.6.44 1.45.11 1.6-.62L22 5.2c.17-.8-.62-1.4-1-1z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path d="m7.4 14.4 9.9-6.6-7.6 7.8" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" />
    </svg>
  );
}
