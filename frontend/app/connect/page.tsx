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
  const [deepLink, setDeepLink] = useState('');
  const [challengeNonce, setChallengeNonce] = useState('');

  useEffect(() => {
    if (!challengeNonce) return;
    let stopped = false;
    const poll = async () => {
      try {
        const result = await api.pollLoginChallenge(challengeNonce);
        if (stopped || result.status !== 'verified' || !result.token) return;
        stopped = true;
        setToken(result.token);
        window.location.href = '/';
      } catch {
        // Retry on the next interval while the challenge is valid.
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [challengeNonce]);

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
      const r = await api.createLoginChallenge(username);
      setDeepLink(r.deepLink);
      setChallengeNonce(r.nonce);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'not_started') {
        setError(
          'Vẫn chưa thấy tài khoản. Hãy mở bot, nhấn Start rồi thử tạo lại liên kết xác nhận.',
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
        <img
          className="brand-mark"
          src="/csgoempire-logo.svg"
          alt="CSGOEmpire"
          style={{ width: 48, height: 48 }}
        />
        <h1 className="screen-title">Kết nối với bot</h1>
        <p className="login-sub">
          Bạn chưa kết nối với bot. Bấm nút bên dưới để mở Telegram, sau đó nhấn <b>Start</b> (hoặc gửi{' '}
          <b>/start</b>) cho bot.
        </p>

        {deepLink ? (
          <a className="btn btn-accent btn-block connect-cta" href={deepLink} target="_blank" rel="noreferrer">
            <TelegramIcon />
            Mở Telegram để xác nhận
          </a>
        ) : (
          <a className="btn btn-accent btn-block connect-cta" href={BOT_URL} target="_blank" rel="noreferrer">
            <TelegramIcon />
            Mở Telegram &amp; nhấn Start
          </a>
        )}

        <button
          type="button"
          className="btn btn-ghost btn-block connect-cta"
          onClick={() => void check()}
          disabled={busy || !username || !!challengeNonce}
        >
          {busy ? 'Đang tạo liên kết…' : challengeNonce ? 'Đang chờ Telegram xác nhận…' : 'Tạo liên kết xác nhận'}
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
