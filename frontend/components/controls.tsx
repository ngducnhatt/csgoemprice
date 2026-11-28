'use client';

import { useEffect, useRef, useState } from 'react';
import { useSpring } from '../lib/spring';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
}

/**
 * Segmented control kiểu iOS: thanh trượt (thumb) chạy bằng spring tới hạn,
 * luôn bắt đầu từ vị trí hiện tại nên chuyển liên tục khi bấm liên tục.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: SegmentOption<T>[];
  value: T;
  onChange: (v: T) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [innerWidth, setInnerWidth] = useState(0);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const update = () => setInnerWidth(el.clientWidth - 6);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const index = Math.max(0, options.findIndex((o) => o.value === value));
  const p = useSpring(index, { response: 0.3, dampingRatio: 1 });

  const step = innerWidth > 0 ? innerWidth / options.length : 0;

  return (
    <div className="segmented" ref={boxRef} role="tablist">
      <span
        className="segmented-thumb"
        style={{ width: step, transform: `translateX(${p * step}px)` }}
        aria-hidden="true"
      />
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="tab"
          aria-selected={o.value === value}
          className={`segmented-option ${o.value === value ? 'active' : ''}`}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Switch kiểu iOS: nút tròn chạy spring (damping 1 — không bounce, chỉ nhẹ
 * và mượt), nền đổi màu tức thì khi bật.
 */
export function Switch({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  const t = useSpring(checked ? 1 : 0, { response: 0.24, dampingRatio: 1 });
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      data-on={checked}
      className="switch"
      onClick={onChange}
    >
      <span className="switch-thumb" style={{ transform: `translateX(${t * 22}px)` }} />
    </button>
  );
}
