'use client';

import { useEffect, useRef, useState } from 'react';

export interface SpringOptions {
  /** Thời gian phản hồi (giây). Nhỏ = nhanh. Mặc định 0.35. */
  response?: number;
  /** Tỷ số damping: 1 = tới hạn (không vọt lố), <1 = bounce nhẹ. Mặc định 1. */
  dampingRatio?: number;
}

/**
 * Chuyển đổi (response, dampingRatio) -> (stiffness, damping) theo cách Apple
 * mô tả trong Designing Fluid Interfaces (WWDC 2018): người thiết kế chỉ quan
 * tâm 2 tham số vật lý, không phải bộ ba mass/stiffness/damping.
 */
export function springStiffnessDamping(opts: SpringOptions): { k: number; c: number } {
  const response = Math.max(0.05, opts.response ?? 0.35);
  const dampingRatio = Math.min(Math.max(opts.dampingRatio ?? 1, 0.1), 2);
  const k = (2 * Math.PI / response) ** 2; // mass = 1
  const c = 2 * dampingRatio * Math.sqrt(k);
  return { k, c };
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * Hook spring: giá trị mục tiêu có thể đổi giữa chừng, hoạt ảnh luôn bắt đầu
 * từ giá trị hiện tại và giữ vận tốc cũ -> chuyển động luôn liên tục
 * (interruptible), không bao giờ nhảy.
 */
export function useSpring(target: number, opts: SpringOptions = {}): number {
  const [display, setDisplay] = useState(target);
  const state = useRef({ value: target, velocity: 0, target, raf: 0, last: 0 });
  const optsRef = useRef(opts);
  optsRef.current = opts;

  useEffect(() => {
    const s = state.current;
    if (prefersReducedMotion()) {
      s.value = target;
      s.target = target;
      s.velocity = 0;
      setDisplay(target);
      return;
    }
    s.target = target;
    cancelAnimationFrame(s.raf);
    s.last = 0;

    const step = (now: number) => {
      const dt = Math.min((now - (s.last || now)) / 1000, 1 / 30);
      s.last = now;
      const { k, c } = springStiffnessDamping(optsRef.current);
      const accel = k * (s.target - s.value) - c * s.velocity;
      s.velocity += accel * dt;
      s.value += s.velocity * dt;
      if (Math.abs(s.value - s.target) < 0.0005 && Math.abs(s.velocity) < 0.0005) {
        s.value = s.target;
        s.velocity = 0;
        setDisplay(s.target);
        s.raf = 0;
        return;
      }
      setDisplay(s.value);
      s.raf = requestAnimationFrame(step);
    };
    s.raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(s.raf);
  }, [target]);

  return display;
}

/**
 * Spring dạng class cho các tương tác cử chỉ (sheet kéo). Cho phép:
 * - setTarget(target, initialVelocity) — bàn giao vận tốc thả tay (velocity handoff)
 * - stop() rồi set trực tiếp giá trị khi người dùng chạm giữa chừng
 * - onFrame callback để ghi transform mỗi frame
 */
export class Spring {
  value: number;
  velocity = 0;
  onFrame?: (value: number) => void;

  private target: number;
  private raf = 0;
  private last = 0;

  constructor(
    initial: number,
    private opts: SpringOptions = {},
  ) {
    this.value = initial;
    this.target = initial;
  }

  get settled(): boolean {
    return Math.abs(this.value - this.target) < 0.5 && Math.abs(this.velocity) < 1;
  }

  /** Đặt giá trị tức thì (dùng khi đang kéo tay). */
  setValue(v: number): void {
    this.value = v;
  }

  setTarget(t: number, initialVelocity?: number): void {
    this.target = t;
    if (initialVelocity !== undefined) this.velocity = initialVelocity;
    this.start();
  }

  stop(): void {
    cancelAnimationFrame(this.raf);
    this.raf = 0;
  }

  private start(): void {
    if (prefersReducedMotion()) {
      this.value = this.target;
      this.velocity = 0;
      this.onFrame?.(this.value);
      return;
    }
    if (this.raf) return;
    this.last = 0;
    const step = (now: number) => {
      const dt = Math.min((now - (this.last || now)) / 1000, 1 / 30);
      this.last = now;
      const { k, c } = springStiffnessDamping(this.opts);
      const accel = k * (this.target - this.value) - c * this.velocity;
      this.velocity += accel * dt;
      this.value += this.velocity * dt;
      if (this.settled) {
        this.value = this.target;
        this.velocity = 0;
        this.raf = 0;
      } else {
        this.raf = requestAnimationFrame(step);
      }
      this.onFrame?.(this.value);
    };
    this.raf = requestAnimationFrame(step);
  }
}
