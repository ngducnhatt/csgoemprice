'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  api,
  getToken,
  setToken,
  type Currency,
  type Deal,
  type Filter,
  type FilterConditions,
  type User,
} from '../lib/api';
import { useTelegramQrLogin } from '../lib/useTelegramQrLogin';
import TelegramQrLogin from '../components/TelegramQrLogin';
import Sheet from '../components/Sheet';
import { SegmentedControl, Switch } from '../components/controls';

const CATEGORIES = [
  'Knife',
  'Gloves',
  'Rifle',
  'Sniper Rifle',
  'Pistol',
  'SMG',
  'Shotgun',
  'Machinegun',
  'Container',
  'Sticker',
  'Agent',
  'Music Kit',
  'Charm',
  'Patch',
  'Keychain',
];
const EXTERIORS = ['FN', 'MW', 'FT', 'WW', 'BS'];
const DISCOUNTS = [0, 6, 12];
const CURRENCIES: { value: Currency; label: string }[] = [
  { value: 'coin', label: 'Coin' },
  { value: 'usd', label: 'USD' },
  { value: 'eur', label: 'EUR' },
  { value: 'gbp', label: 'GBP' },
];
const CURRENCY_SYMBOL: Record<string, string> = { usd: '$', eur: '€', gbp: '£' };
const STEAM_ICON_BASE = 'https://community.cloudflare.steamstatic.com/economy/image/';

const WORKER_URL = process.env.NEXT_PUBLIC_WORKER_URL || '';
const BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || '';

export default function Home() {
  const [authed, setAuthed] = useState(false);
  const [checking, setChecking] = useState(true);
  const [user, setUser] = useState<User | null>(null);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [deals, setDeals] = useState<Deal[]>([]);
  const [error, setError] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editingFilter, setEditingFilter] = useState<Filter | null>(null);

  const load = useCallback(async () => {
    if (!getToken()) return;
    setError('');
    try {
      const [me, fs, ds] = await Promise.all([api.me(), api.filters(), api.deals(50)]);
      setUser(me.user);
      setFilters(fs.filters);
      setDeals(ds.deals);
      setAuthed(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Lỗi tải dữ liệu');
    }
  }, []);

  // Dev-only: seed phiên bằng ?seed=<token> (&sheet=1 để mở sheet) — chỉ phục vụ kiểm thử giao diện.
  useEffect(() => {
    if (process.env.NODE_ENV !== 'development') return;
    const params = new URLSearchParams(window.location.search);
    const seed = params.get('seed');
    if (seed) setToken(seed);
    if (params.get('sheet')) setSheetOpen(true);
    window.history.replaceState(null, '', '/');
  }, []);

  useEffect(() => {
    if (!getToken()) {
      setChecking(false);
      return;
    }
    void load().finally(() => setChecking(false));
  }, [load]);

  const logout = () => {
    setToken(null);
    setAuthed(false);
    setUser(null);
    setFilters([]);
    setDeals([]);
  };

  const changeCurrency = async (currency: Currency) => {
    const prev = user;
    setUser((u) => (u ? { ...u, currency } : u));
    try {
      const r = await api.updateMe({ currency });
      setUser(r.user);
      await load();
    } catch (e) {
      setUser(prev);
      setError(e instanceof Error ? e.message : 'Lỗi');
    }
  };

  const toggleFilter = async (f: Filter) => {
    try {
      await api.updateFilter(f.id, { is_active: f.is_active ? 0 : 1 });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Lỗi');
    }
  };

  const removeFilter = async (f: Filter) => {
    try {
      await api.deleteFilter(f.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Lỗi');
    }
  };

  const openCreate = () => {
    setEditingFilter(null);
    setSheetOpen(true);
  };

  const openEdit = (f: Filter) => {
    setEditingFilter(f);
    setSheetOpen(true);
  };

  const activeFilters = filters.filter((f) => f.is_active).length;
  const deals24h = deals.filter((d) => msAgo(d.created_at) < 86_400_000).length;
  const lastDealLabel = deals.length > 0 ? timeAgo(deals[0].created_at) : '—';
  const todayLabel = new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'long' });

  if (!WORKER_URL) {
    return (
      <div className="screen-center">
        <BrandMark big />
        <h1 className="screen-title">CSGOEmpire Deals</h1>
        <p>
          Thiếu biến môi trường <code>NEXT_PUBLIC_WORKER_URL</code>. Tạo file <code>.env.local</code> rồi
          khởi động lại.
        </p>
      </div>
    );
  }

  if (checking) {
    return (
      <div className="screen-center">
        <BrandMark big />
        <span className="loader" aria-hidden="true" />
        <p>Đang kiểm tra phiên đăng nhập…</p>
      </div>
    );
  }

  if (!authed) {
    return <LoginScreen onLoggedIn={load} error={error} />;
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <BrandMark />
            <span className="brand-name">CSGOEmpire Deals</span>
          </div>
          <SegmentedControl
            options={CURRENCIES}
            value={user?.currency ?? 'coin'}
            onChange={(v) => void changeCurrency(v)}
          />
          <div className="topbar-actions">
            {user?.username && (
              <span className="user-chip">
                <span className="user-chip-dot" aria-hidden="true" />@{user.username}
              </span>
            )}
            <button className="btn btn-ghost btn-sm" onClick={logout}>
              Đăng xuất
            </button>
          </div>
        </div>
      </header>

      <main className="main">
        {error && (
          <div className="banner banner-error rise" style={riseVars(0)} role="alert">
            <AlertIcon className="banner-icon" />
            <div className="banner-body">
              {error}
              <div className="banner-actions">
                <button className="btn btn-ghost btn-sm" onClick={() => setError('')}>
                  Đóng
                </button>
              </div>
            </div>
          </div>
        )}

        {user && !user.chat_id && (
          <div className="banner banner-warn rise" style={riseVars(0)}>
            <AlertIcon className="banner-icon" />
            <div className="banner-body">
              <strong>Chưa kích hoạt thông báo Telegram.</strong> Bạn chưa nhấn <b>/start</b> cho bot nên
              chưa nhận được tin nhắn deal. Mở{' '}
              <a href={`https://t.me/${BOT_USERNAME}`} target="_blank" rel="noreferrer">
                @{BOT_USERNAME}
              </a>{' '}
              và nhấn <b>Start</b>.
              <div className="banner-actions">
                <button className="btn btn-ghost btn-sm" onClick={() => void load()}>
                  Tôi đã nhấn Start — kiểm tra lại
                </button>
              </div>
            </div>
          </div>
        )}

        <section className="hero rise" style={riseVars(0)} aria-label="Thống kê hoạt động">
          <p className="hero-eyebrow">Hôm nay · {todayLabel}</p>
          <div className="hero-stats">
            <div className="stat">
              <div className="stat-label">Filter đang bật</div>
              <div className="stat-value stat-value-gold">{activeFilters}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Deal 24 giờ qua</div>
              <div className="stat-value">{deals24h}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Deal gần nhất</div>
              <div className="stat-value stat-value-text">{lastDealLabel}</div>
            </div>
          </div>
        </section>

        <section className="section rise" style={riseVars(1)}>
          <div className="section-head">
            <h2 className="section-title">
              Bộ lọc theo dõi<span className="section-count">{filters.length}</span>
            </h2>
            <button className="btn btn-accent" onClick={openCreate}>
              + Tạo filter
            </button>
          </div>

          {filters.length === 0 ? (
            <div className="card">
              <div className="empty">
                <div className="empty-tile">
                  <TuneIcon className="empty-icon" />
                </div>
                <p className="empty-text">
                  Chưa có bộ lọc nào. Tạo filter đầu tiên để bot báo cho bạn mỗi khi có item giá tốt.
                </p>
              </div>
            </div>
          ) : (
            <div className="stack">
              {filters.map((f, i) => (
                <FilterCard
                  key={f.id}
                  f={f}
                  style={riseVars(i)}
                  onToggle={() => void toggleFilter(f)}
                  onRemove={() => void removeFilter(f)}
                  onEdit={() => openEdit(f)}
                />
              ))}
            </div>
          )}
        </section>

        <section className="section rise" style={riseVars(2)}>
          <div className="section-head">
            <h2 className="section-title">
              Deals gần đây<span className="section-count">{deals.length}</span>
            </h2>
            <button className="btn btn-ghost btn-sm" onClick={() => void load()}>
              Làm mới
            </button>
          </div>

          {deals.length === 0 ? (
            <div className="card">
              <div className="empty">
                <div className="empty-tile">
                  <SparkIcon className="empty-icon" />
                </div>
                <p className="empty-text">
                  Chưa có deal nào được báo. Khi bot tìm thấy item khớp filter, chúng sẽ xuất hiện ở đây.
                </p>
              </div>
            </div>
          ) : (
            <div className="stack">
              {deals.map((d, i) => (
                <DealCard
                  key={`${d.item_id}-${i}`}
                  d={d}
                  currency={user?.currency ?? 'coin'}
                  style={riseVars(i)}
                />
              ))}
            </div>
          )}
        </section>
      </main>

      <Sheet
        open={sheetOpen}
        onClose={() => {
          setSheetOpen(false);
          setEditingFilter(null);
        }}
        title={editingFilter ? 'Sửa filter' : 'Tạo filter mới'}
      >
        <FilterBuilder
          initial={editingFilter ?? undefined}
          onDone={async () => {
            setSheetOpen(false);
            setEditingFilter(null);
            await load();
          }}
          onError={setError}
        />
      </Sheet>
    </div>
  );
}

/* ---------- helpers ---------- */

function riseVars(i: number): CSSProperties {
  return { '--i': Math.min(i, 8) } as CSSProperties;
}

function parseIconUrl(deal: Deal): string | undefined {
  if (!deal.payload) return undefined;
  try {
    const p = JSON.parse(deal.payload) as { icon_url?: string };
    if (!p.icon_url) return undefined;
    return p.icon_url.startsWith('http') ? p.icon_url : STEAM_ICON_BASE + p.icon_url;
  } catch {
    return undefined;
  }
}

function fmtMoney(n: number | null | undefined, currency: string): string {
  const v = Number.isFinite(n) ? (n as number) : 0;
  const s = v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency === 'coin' ? `${s} coin` : `${CURRENCY_SYMBOL[currency] ?? ''}${s}`;
}

function timeAgo(createdAt: string): string {
  const t = Date.parse(createdAt.replace(' ', 'T') + 'Z');
  if (!Number.isFinite(t)) return createdAt;
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 60) return 'vừa xong';
  const m = s / 60;
  if (m < 60) return `${Math.floor(m)} phút trước`;
  const h = m / 60;
  if (h < 24) return `${Math.floor(h)} giờ trước`;
  return `${Math.floor(h / 24)} ngày trước`;
}

function msAgo(createdAt: string): number {
  const t = Date.parse(createdAt.replace(' ', 'T') + 'Z');
  return Number.isFinite(t) ? Math.max(0, Date.now() - t) : Number.POSITIVE_INFINITY;
}

function initials(name: string): string {
  const clean = name.replace(/★|™/g, '').trim();
  const parts = clean.split(/\s+/);
  return parts.length > 1 ? `${parts[0][0]}${parts[1][0]}` : clean.slice(0, 2);
}

/* ---------- components ---------- */

function BrandMark({ big }: { big?: boolean }) {
  return (
    <span className={`brand-mark${big ? ' big' : ''}`} aria-hidden="true">
      <svg viewBox="0 0 48 48" fill="none">
        <circle cx="24" cy="24" r="19" fill="var(--accent)" />
        <circle cx="24" cy="24" r="19" stroke="rgba(255, 255, 255, 0.28)" strokeWidth="1.4" />
        <circle cx="24" cy="24" r="15.5" stroke="rgba(36, 26, 5, 0.45)" strokeWidth="1.3" />
        <path
          d="M24 8.5v6M24 33.5v6M8.5 24h6M33.5 24h6"
          stroke="var(--accent-ink)"
          strokeWidth="2.8"
          strokeLinecap="round"
        />
        <circle cx="24" cy="24" r="6.5" stroke="var(--accent-ink)" strokeWidth="2.6" />
        <circle cx="24" cy="24" r="2.8" fill="var(--accent-ink)" />
      </svg>
    </span>
  );
}

function LoginScreen({ onLoggedIn, error }: { onLoggedIn: () => Promise<void>; error?: string }) {
  const qrLogin = useTelegramQrLogin(onLoggedIn);
  return (
    <TelegramQrLogin
      qrUrl={qrLogin.qrUrl}
      status={qrLogin.status}
      secondsLeft={qrLogin.secondsLeft}
      error={qrLogin.error || error}
      botUsername={qrLogin.botUsername}
      onRefresh={qrLogin.refresh}
    />
  );
}

function FilterCard({
  f,
  style,
  onToggle,
  onRemove,
  onEdit,
}: {
  f: Filter;
  style: CSSProperties;
  onToggle: () => void;
  onRemove: () => void;
  onEdit: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  const handleDelete = () => {
    if (!confirming) {
      setConfirming(true);
      timer.current = window.setTimeout(() => setConfirming(false), 3500);
      return;
    }
    window.clearTimeout(timer.current);
    onRemove();
  };

  return (
    <div
      className={`card filter-card rise ${f.is_active ? '' : 'is-off'}`}
      style={style}
      onClick={onEdit}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onEdit();
        }
      }}
      role="button"
      tabIndex={0}
      aria-label={`Sửa filter ${f.name}`}
    >
      <div className="filter-info">
        <div className="filter-name">{f.name}</div>
        <div className="filter-meta">
          {describe(f.conditions)}
          {!f.is_active && ' · đang tắt'}
        </div>
      </div>
      <ChevronIcon className="filter-chev" />
      <div className="filter-actions" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
        <Switch checked={!!f.is_active} onChange={onToggle} />
        <button
          className={`btn btn-danger btn-sm ${confirming ? 'confirming' : ''}`}
          onClick={handleDelete}
          aria-label={confirming ? 'Xác nhận xoá filter' : 'Xoá filter'}
        >
          {confirming ? 'Chắc chắn?' : 'Xoá'}
        </button>
      </div>
    </div>
  );
}

function DealCard({
  d,
  currency,
  style,
}: {
  d: Deal;
  currency: string;
  style: CSSProperties;
}) {
  const iconUrl = parseIconUrl(d);
  const isNew = msAgo(d.created_at) < 120_000;
  return (
    <a
      className={`card deal-card rise${isNew ? ' is-new' : ''}`}
      style={style}
      href={`https://csgoempire.com/item/${d.item_id}`}
      target="_blank"
      rel="noopener noreferrer"
      title={`Mở ${d.market_name} trên CSGOEmpire`}
    >
      <div className="deal-thumb">
        {iconUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={iconUrl} alt={d.market_name} loading="lazy" referrerPolicy="no-referrer" />
        ) : (
          <span className="deal-thumb-fallback">{initials(d.market_name)}</span>
        )}
      </div>
      <div className="deal-name">
        <div className="deal-title">{d.market_name}</div>
        <div className="deal-time">{timeAgo(d.created_at)}</div>
      </div>
      <div className="deal-price">
        <div className="deal-price-main">{fmtMoney(d.market_value, currency)}</div>
        <div className="deal-price-sub">Rec {fmtMoney(d.suggested_price, currency)}</div>
      </div>
      <div className="deal-badge">−{(-d.above_recommended_price).toFixed(1)}%</div>
      <ExternalIcon className="deal-ext" />
    </a>
  );
}

function describe(c: FilterConditions): string {
  const parts = [`giảm ≥ ${c.discountPctMin ?? 0}%`];
  if (c.priceMin != null || c.priceMax != null) parts.push(`giá ${c.priceMin ?? 0}-${c.priceMax ?? '∞'}`);
  if (c.categories?.length) parts.push(c.categories.join('/'));
  if (c.search) parts.push(`"${c.search}"`);
  return parts.join(' · ');
}

interface Draft {
  name: string;
  discount: string;
  priceMin: string;
  priceMax: string;
  categories: string[];
  exteriors: string[];
  stattrak: 'any' | 'yes' | 'no';
  floatMin: string;
  floatMax: string;
  search: string;
  hasStickers: 'any' | 'yes' | 'no';
}

function FilterBuilder({
  initial,
  onDone,
  onError,
}: {
  initial?: Filter;
  onDone: () => Promise<void>;
  onError: (s: string) => void;
}) {
  const c = initial?.conditions;
  const numToStr = (n: number | null | undefined): string => (n == null || !Number.isFinite(n) ? '' : String(n));
  const [d, setD] = useState<Draft>({
    name: initial?.name ?? '',
    discount: c?.discountPctMin != null ? String(c.discountPctMin) : '0',
    priceMin: numToStr(c?.priceMin),
    priceMax: numToStr(c?.priceMax),
    categories: c?.categories ?? [],
    exteriors: c?.exteriors ?? [],
    stattrak: c?.stattrak ?? 'any',
    floatMin: numToStr(c?.floatMin),
    floatMax: numToStr(c?.floatMax),
    search: c?.search ?? '',
    hasStickers: c?.hasStickers ?? 'any',
  });
  const [saving, setSaving] = useState(false);

  // Autocomplete cho ô "Tìm tên item"
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const [dropUp, setDropUp] = useState(false);
  const searchSeq = useRef(0);
  const searchFocused = useRef(false);
  const skipNextSearch = useRef(false);
  const searchWrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (skipNextSearch.current) {
      skipNextSearch.current = false;
      return;
    }
    const q = d.search.trim();
    if (q.length < 2) {
      setSuggestions([]);
      setSuggestOpen(false);
      return;
    }
    const seq = ++searchSeq.current;
    const timer = window.setTimeout(() => {
      api
        .searchItems(q)
        .then((r) => {
          if (seq !== searchSeq.current) return;
          setSuggestions(r.items);
          setActiveIdx(-1);
          if (searchFocused.current && r.items.length > 0) {
            const rect = searchWrapRef.current?.getBoundingClientRect();
            setDropUp(!!rect && window.innerHeight - rect.bottom < 300);
            setSuggestOpen(true);
          }
        })
        .catch(() => {
          if (seq === searchSeq.current) setSuggestions([]);
        });
    }, 320);
    return () => window.clearTimeout(timer);
  }, [d.search]);

  const toggle = (arr: string[], v: string): string[] =>
    arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v];

  const set = (k: keyof Draft, v: string | string[]) => setD((p) => ({ ...p, [k]: v }));

  const pickSuggestion = (name: string) => {
    setSuggestOpen(false);
    setActiveIdx(-1);
    if (name === d.search) return;
    skipNextSearch.current = true;
    set('search', name);
    setSuggestions([]);
  };

  const num = (s: string): number | null => {
    const n = parseFloat(s);
    return Number.isFinite(n) ? n : null;
  };

  const save = async () => {
    const conditions: FilterConditions = {
      discountPctMin: Math.max(0, parseInt(d.discount || '0', 10) || 0),
      priceMin: d.priceMin === '' ? null : num(d.priceMin),
      priceMax: d.priceMax === '' ? null : num(d.priceMax),
      categories: d.categories.length ? d.categories : null,
      exteriors: d.exteriors.length ? d.exteriors : null,
      stattrak: d.stattrak,
      floatMin: d.floatMin === '' ? null : num(d.floatMin),
      floatMax: d.floatMax === '' ? null : num(d.floatMax),
      search: d.search.trim() || null,
      hasStickers: d.hasStickers,
    };
    setSaving(true);
    try {
      const payload = { name: d.name.trim() || `Giảm ≥ ${conditions.discountPctMin}%`, conditions };
      if (initial) await api.updateFilter(initial.id, payload);
      else await api.createFilter(payload);
      await onDone();
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Lỗi tạo filter');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="fb-grid">
        {/* Hàng 1 — tên thông báo */}
        <div className="field">
          <label>Tên thông báo</label>
          <input value={d.name} onChange={(e) => set('name', e.target.value)} placeholder="vd: Dao rẻ 20%" />
        </div>

        {/* Hàng 2 — danh mục */}
        <div className="fb-block">
          <h3 className="fb-section-title">Danh mục</h3>
          <div className="fb-chips">
            {CATEGORIES.map((c) => (
              <span
                key={c}
                className={`chip ${d.categories.includes(c) ? 'on' : ''}`}
                onClick={() => set('categories', toggle(d.categories, c))}
              >
                {c}
              </span>
            ))}
          </div>
        </div>

        {/* Hàng 3 — tên item (không bắt buộc) */}
        <div className="field">
          <label>Tên item (không bắt buộc)</label>
          <div className="suggest" ref={searchWrapRef}>
            <input
              value={d.search}
              onChange={(e) => set('search', e.target.value)}
              onFocus={() => {
                searchFocused.current = true;
                if (suggestions.length > 0) setSuggestOpen(true);
              }}
              onBlur={() => {
                searchFocused.current = false;
                window.setTimeout(() => setSuggestOpen(false), 120);
              }}
              onKeyDown={(e) => {
                if (!suggestOpen || suggestions.length === 0) return;
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setActiveIdx((i) => (i + 1) % suggestions.length);
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActiveIdx((i) => (i - 1 + suggestions.length) % suggestions.length);
                } else if (e.key === 'Enter' && activeIdx >= 0) {
                  e.preventDefault();
                  pickSuggestion(suggestions[activeIdx]);
                } else if (e.key === 'Escape') {
                  setSuggestOpen(false);
                }
              }}
              placeholder="AK-47 | Redline"
              autoComplete="off"
              role="combobox"
              aria-expanded={suggestOpen}
              aria-autocomplete="list"
            />
            {suggestOpen && suggestions.length > 0 && (
              <ul className={`suggest-list${dropUp ? ' up' : ''}`} role="listbox">
                {suggestions.map((name, i) => (
                  <li key={name}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={i === activeIdx}
                      className={`suggest-item${i === activeIdx ? ' on' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pickSuggestion(name)}
                    >
                      {name}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Hàng 4 — giảm giá, giá min, giá max */}
        <div className="fb-row fb-row-3">
          <div className="field">
            <label>Giảm giá tối thiểu (%)</label>
            <div className="discount-row">
              {DISCOUNTS.map((x) => (
                <span
                  key={x}
                  className={`chip ${d.discount === String(x) ? 'on' : ''}`}
                  onClick={() => set('discount', String(x))}
                >
                  {x}%
                </span>
              ))}
              <input value={d.discount} onChange={(e) => set('discount', e.target.value)} />
            </div>
          </div>
          <div className="field">
            <label>Giá min</label>
            <input value={d.priceMin} onChange={(e) => set('priceMin', e.target.value)} placeholder="0" />
          </div>
          <div className="field">
            <label>Giá max</label>
            <input value={d.priceMax} onChange={(e) => set('priceMax', e.target.value)} placeholder="∞" />
          </div>
        </div>

        {/* Hàng 5 — exterior, float min/max, StatTrak, Sticker */}
        <div className="fb-row fb-row-5">
          <div className="field">
            <label>Exterior</label>
            <div className="fb-chips">
              {EXTERIORS.map((c) => (
                <span
                  key={c}
                  className={`chip ${d.exteriors.includes(c) ? 'on' : ''}`}
                  onClick={() => set('exteriors', toggle(d.exteriors, c))}
                >
                  {c}
                </span>
              ))}
            </div>
          </div>
          <div className="field">
            <label>Float min</label>
            <input value={d.floatMin} onChange={(e) => set('floatMin', e.target.value)} placeholder="0.00" />
          </div>
          <div className="field">
            <label>Float max</label>
            <input value={d.floatMax} onChange={(e) => set('floatMax', e.target.value)} placeholder="0.25" />
          </div>
          <div className="field">
            <label>StatTrak</label>
            <select value={d.stattrak} onChange={(e) => set('stattrak', e.target.value)}>
              <option value="any">Bất kỳ</option>
              <option value="yes">Có</option>
              <option value="no">Không</option>
            </select>
          </div>
          <div className="field">
            <label>Sticker</label>
            <select value={d.hasStickers} onChange={(e) => set('hasStickers', e.target.value)}>
              <option value="any">Bất kỳ</option>
              <option value="yes">Có</option>
              <option value="no">Không</option>
            </select>
          </div>
        </div>
      </div>

      <div className="fb-footer">
        <button className="btn btn-accent btn-block" onClick={() => void save()} disabled={saving}>
          {saving ? 'Đang lưu…' : initial ? 'Lưu thay đổi' : 'Lưu filter'}
        </button>
        <button className="btn btn-ghost" onClick={() => void onDone()}>
          Huỷ
        </button>
      </div>
    </div>
  );
}

/* ---------- icons ---------- */

function AlertIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.6" />
      <path d="M12 7.5v5.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="12" cy="16.4" r="1.05" fill="currentColor" />
    </svg>
  );
}

function TuneIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 7h16M4 17h16M8 4v6M16 14v6M12 11v9"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function SparkIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4L12 3zM18.5 16l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8.8-2.2z"
        fill="currentColor"
      />
    </svg>
  );
}

function ChevronIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function ExternalIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M14 5h5v5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M19 5l-9 9" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      <path
        d="M18 13v5a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}
