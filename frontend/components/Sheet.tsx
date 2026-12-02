'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Spring } from '../lib/spring';

interface SheetProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}

/**
 * Bottom sheet kiểu Apple:
 * - Vào/ra bằng spring (damping 0.8, response 0.35 — như sheet của iOS)
 * - Kéo header xuống: nội dung dính 1:1 theo ngón tay, quá mép thì rubber-band
 * - Thả tay: bàn giao vận tốc cho spring -> đóng nếu đủ momentum, nếu không bật lại
 * - Chạm giữa chừng khi đang animate sẽ giật lại đúng vị trí đang hiển thị
 */
export default function Sheet({ open, onClose, title, children }: SheetProps) {
  const [mounted, setMounted] = useState(open);
  const sheetRef = useRef<HTMLDivElement>(null);
  const scrimRef = useRef<HTMLDivElement>(null);
  const springRef = useRef<Spring | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startOffset: number;
    lastY: number;
    lastT: number;
    velocity: number;
  } | null>(null);
  const closingRef = useRef(false);

  const apply = useCallback((offset: number, height: number) => {
    const sheet = sheetRef.current;
    const scrim = scrimRef.current;
    if (sheet) sheet.style.transform = `translate3d(0, ${offset}px, 0)`;
    if (scrim) {
      const p = Math.max(0, Math.min(1, 1 - offset / (height * 0.6)));
      scrim.style.opacity = String(p);
    }
  }, []);

  // Khoảng trượt để sheet ra hẳn khỏi viewport (desktop: sheet căn giữa nên phải trượt
  // quá đáy màn hình, không chỉ bằng chiều cao của nó — nếu không sẽ khựng rồi mới biến mất).
  const travel = () => {
    const sheet = sheetRef.current;
    if (!sheet) return 600;
    const base = sheet.getBoundingClientRect().top - (springRef.current?.value ?? 0);
    return Math.max(sheet.offsetHeight, window.innerHeight - base + 8);
  };

  const getSpring = () => {
    if (!springRef.current) {
      const s = new Spring(0, { response: 0.38, dampingRatio: 0.8 });
      s.onFrame = (v) => {
        apply(v, sheetRef.current?.offsetHeight ?? 600);
        if (closingRef.current && s.settled) {
          closingRef.current = false;
          setMounted(false);
        }
      };
      springRef.current = s;
    }
    return springRef.current;
  };

  // Mở: mount + spring về 0. Đóng: spring về hết chiều cao rồi unmount.
  useEffect(() => {
    if (open) {
      setMounted(true);
      closingRef.current = false;
      const s = getSpring();
      s.stop();
      if (s.value > 0 && sheetRef.current) {
        // Bắt đầu từ vị trí đang có (interruptible) thay vì nhảy về dưới rồi bay lên.
        apply(s.value, sheetRef.current.offsetHeight);
      } else {
        s.setValue(travel());
        apply(s.value, sheetRef.current?.offsetHeight ?? 600);
      }
      s.setTarget(0);
      document.body.style.overflow = 'hidden';
    } else if (mounted) {
      closingRef.current = true;
      const s = getSpring();
      s.setTarget(travel(), dragRef.current ? dragRef.current.velocity : undefined);
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  const onPointerDown = (e: React.PointerEvent) => {
    dragRef.current = {
      pointerId: e.pointerId,
      startY: e.clientY,
      startOffset: springRef.current?.value ?? 0,
      lastY: e.clientY,
      lastT: performance.now(),
      velocity: 0,
    };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    const now = performance.now();
    const dt = Math.max(8, now - d.lastT);
    const instV = (e.clientY - d.lastY) / dt; // px/ms
    d.velocity = d.velocity * 0.6 + instV * 0.4; // EMA làm mượt
    d.lastY = e.clientY;
    d.lastT = now;

    let offset = d.startOffset + (e.clientY - d.startY);
    if (offset < 0) offset *= 0.35; // rubber-band khi kéo quá mép trên
    const s = getSpring();
    s.stop(); // giật animation giữa chừng: tay nắm lấy đúng vị trí hiện tại
    s.setValue(offset);
    apply(offset, sheetRef.current?.offsetHeight ?? 600);
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId) return;
    dragRef.current = null;
    const s = getSpring();
    const height = sheetRef.current?.offsetHeight ?? 600;
    const offset = s.value;
    // Nếu sheet đang đóng mà bị người dùng nắm lại và kéo lên -> huỷ đóng.
    if (closingRef.current) {
      if (offset < height * 0.5 && d.velocity < 0.2) {
        closingRef.current = false;
        s.setTarget(0, d.velocity);
      } else {
        s.setTarget(travel(), d.velocity);
      }
      return;
    }
    const shouldClose = d.velocity > 0.5 || offset > Math.min(220, height * 0.3);
    if (shouldClose) {
      onClose();
      closingRef.current = true;
      s.setTarget(travel(), d.velocity);
    } else {
      // Bàn giao vận tốc thả tay cho cú bật lại -> không có "brick wall".
      s.setTarget(0, d.velocity);
    }
  };

  if (!mounted || typeof document === 'undefined') return null;

  return createPortal(
    <div className="sheet-root" role="presentation">
      <div
        ref={scrimRef}
        className="sheet-scrim"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={sheetRef}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div
          className="sheet-grab"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          <span className="sheet-grabber" aria-hidden="true" />
          <div className="sheet-head">
            <h2 className="sheet-title">{title}</h2>
            <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
              Đóng
            </button>
          </div>
        </div>
        <div className="sheet-body">{children}</div>
      </div>
    </div>,
    document.body,
  );
}
