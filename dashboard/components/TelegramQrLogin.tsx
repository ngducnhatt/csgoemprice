'use client';

/**
 * TelegramQrLogin
 *
 * Presentational QR-login screen for Telegram. The parent owns the login
 * session, polling and countdown; this component only renders the current
 * state and asks for a new code through `onRefresh`.
 *
 * Usage:
 *
 * ```tsx
 * <TelegramQrLogin
 *   qrUrl={login?.qrUrl ?? null}
 *   status={status}
 *   secondsLeft={secondsLeft}
 *   error={error}
 *   botUsername="my_deals_bot"
 *   onRefresh={() => void startTelegramLogin()}
 * />
 * ```
 */

import { useEffect, useId, useState } from 'react';
import styles from '../app/qr-login.module.css';

export type QrStatus = 'loading' | 'pending' | 'confirmed' | 'expired' | 'error';

export interface TelegramQrLoginProps {
  qrUrl: string | null;
  status: QrStatus;
  secondsLeft: number;
  error?: string;
  botUsername?: string;
  onRefresh: () => void;
}

const FALLBACK_ERROR = 'Không thể kết nối tới Telegram. Vui lòng thử lại.';

function formatCountdown(totalSeconds: number): string {
  const safeSeconds = Number.isFinite(totalSeconds) ? Math.max(0, Math.floor(totalSeconds)) : 0;
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;

  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function getFriendlyError(message?: string): string {
  const firstLine = (message ?? '').split(/\r?\n/, 1)[0]?.trim() ?? '';
  const cleaned = firstLine.replace(/^(?:error|typeerror|rangeerror|networkerror|fetcherror):\s*/i, '');

  if (!cleaned) return FALLBACK_ERROR;
  return cleaned.length > 160 ? `${cleaned.slice(0, 157)}…` : cleaned;
}

export default function TelegramQrLogin({
  qrUrl,
  status,
  secondsLeft,
  error,
  botUsername,
  onRefresh,
}: TelegramQrLoginProps) {
  const titleId = useId();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!qrUrl) {
      setQrDataUrl(null);
      setQrError(null);
      return;
    }

    let cancelled = false;
    setQrDataUrl(null);
    setQrError(null);

    const generateQr = async () => {
      try {
        const QRCode = await import('qrcode');
        const dataUrl = await QRCode.toDataURL(qrUrl, {
          errorCorrectionLevel: 'H',
          margin: 1,
          width: 640,
          color: { dark: '#ffffff', light: '#2a2a2e' },
        });

        if (!cancelled) setQrDataUrl(dataUrl);
      } catch {
        if (!cancelled) {
          setQrError('Không thể tạo mã QR. Vui lòng thử lại.');
        }
      }
    };

    void generateQr();

    return () => {
      cancelled = true;
    };
  }, [qrUrl, attempt]);

  const countdown = formatCountdown(secondsLeft);
  const errorMessage = getFriendlyError(error);
  const qrAlt = botUsername
    ? `Mã QR đăng nhập Telegram cho @${botUsername}`
    : 'Mã QR đăng nhập Telegram';

  const showQr = qrDataUrl !== null && status !== 'error';
  const showSpinner =
    status === 'loading' || (status === 'pending' && qrDataUrl === null && qrError === null);
  const showQrError =
    qrDataUrl === null &&
    qrError !== null &&
    (status === 'loading' || status === 'pending');
  const isDimmed = status === 'confirmed' || status === 'expired';

  const liveMessage =
    status === 'loading'
      ? 'Đang tạo mã QR.'
      : status === 'pending'
        ? qrDataUrl
          ? 'Mã QR đã sẵn sàng. Quét mã bằng ứng dụng Telegram.'
          : 'Đang tạo mã QR.'
        : status === 'expired'
          ? 'Mã QR đã hết hạn. Tạo mã mới để tiếp tục.'
          : status === 'error'
            ? errorMessage
            : '';

  const handleRetry = () => {
    setQrError(null);
    setAttempt((value) => value + 1);
    onRefresh();
  };

  return (
    <div className={styles.screen}>
      <section className={styles.card} aria-labelledby={titleId}>
        <div
          className={`${styles.qrPanel} ${showQrError ? styles.qrPanelError : ''}`}
          aria-busy={showSpinner || undefined}
        >
          {showQr && (
            <img
              className={`${styles.qrImage} ${isDimmed ? styles.qrImageDimmed : ''}`}
              src={qrDataUrl}
              alt={qrAlt}
              width={640}
              height={640}
              draggable={false}
            />
          )}

          {showSpinner && (
            <div className={styles.qrLoading}>
              <span className={styles.spinner} aria-hidden="true" />
              <p className={styles.qrLoadingText}>Đang tạo mã QR…</p>
            </div>
          )}

          {showQrError && (
            <div className={styles.qrError}>
              <AlertIcon className={styles.qrErrorIcon} />
              <p className={styles.qrErrorText}>{qrError}</p>
              <button type="button" className={styles.retryButton} onClick={handleRetry}>
                Thử lại
              </button>
            </div>
          )}

          {status === 'error' && (
            <div className={styles.qrError}>
              <AlertIcon className={styles.qrErrorIcon} />
              <p className={styles.qrErrorText}>{errorMessage}</p>
              <button type="button" className={styles.retryButton} onClick={handleRetry}>
                Thử lại
              </button>
            </div>
          )}

          {showQr && status === 'pending' && (
            <span className={styles.telegramBadge} aria-hidden="true">
              <TelegramPlaneIcon />
            </span>
          )}

          {status === 'confirmed' && (
            <div className={`${styles.qrOverlay} ${styles.qrOverlayConfirmed}`}>
              <span className={styles.successBadge} aria-hidden="true">
                <CheckIcon />
              </span>
              <p className={styles.successText} role="status">
                Đăng nhập thành công, đang chuyển…
              </p>
            </div>
          )}

          {status === 'expired' && (
            <div className={styles.qrOverlay}>
              <p className={styles.overlayTitle}>Mã đã hết hạn</p>
              <button type="button" className={styles.primaryButton} onClick={handleRetry}>
                Tạo mã mới
              </button>
            </div>
          )}
        </div>

        <h1 id={titleId} className={styles.title}>
          Đăng nhập bằng mã QR
        </h1>
        <p className={styles.subtitle}>Quét mã bằng ứng dụng Telegram trên điện thoại</p>

        <ol className={styles.steps}>
          <li className={styles.step}>
            <span className={styles.stepNumber} aria-hidden="true">
              1
            </span>
            <span>Mở Telegram trên điện thoại</span>
          </li>
          <li className={styles.step}>
            <span className={styles.stepNumber} aria-hidden="true">
              2
            </span>
            <span>Quét mã QR này bằng camera</span>
          </li>
          <li className={styles.step}>
            <span className={styles.stepNumber} aria-hidden="true">
              3
            </span>
            <span>Nhấn Start trong chat với bot để xác nhận</span>
          </li>
        </ol>

        <div className={styles.srOnly} role="status" aria-live="polite" aria-atomic="true">
          {status === 'confirmed' ? '' : liveMessage}
        </div>

        <div className={styles.footer}>
          {qrUrl ? (
            <a className={styles.primaryLink} href={qrUrl} target="_blank" rel="noreferrer">
              <span>MỞ TELEGRAM TRÊN THIẾT BỊ NÀY</span>
              <ChevronIcon />
            </a>
          ) : (
            <span className={styles.primaryLinkDisabled} aria-disabled="true">
              <span>MỞ TELEGRAM TRÊN THIẾT BỊ NÀY</span>
              <ChevronIcon />
            </span>
          )}

          {status === 'pending' && (
            <div className={styles.secondaryRow}>
              <span className={styles.countdown} role="timer">
                Mã hết hạn sau <span className={styles.countdownTime}>{countdown}</span>
              </span>
              <button type="button" className={styles.refreshButton} onClick={handleRetry}>
                Tạo mã mới
              </button>
            </div>
          )}
        </div>

        <p className={styles.footnote}>
          Dùng camera thường — mục Devices → Add Device trong Telegram không nhận mã này. Không chia sẻ mã
          cho người khác.
        </p>
      </section>
    </div>
  );
}

function TelegramPlaneIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M9.04 15.31l-.38 5.36c.54 0 .78-.23 1.06-.5l2.55-2.44 5.28 3.86c.97.53 1.65.25 1.91-.9l3.46-16.2c.32-1.5-.54-2.08-1.49-1.72L1.8 9.5c-1.45.57-1.43 1.38-.25 1.75l4.75 1.48L17.32 5.4c.52-.34 1-.15.61.19z"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        d="M4.8 12.5l4.4 4.4L19.2 6.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ChevronIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M6 3l5 5-5 5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function AlertIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="M12 7.5v5.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="12" cy="16.4" r="1.05" fill="currentColor" />
    </svg>
  );
}
