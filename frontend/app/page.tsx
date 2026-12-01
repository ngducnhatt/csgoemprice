'use client';

import { useCallback, useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import {
  api,
  ApiError,
  getToken,
  setToken,
  type Currency,
  type Deal,
  type Filter,
  type FilterConditions,
  type User,
} from '../lib/api';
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
  const [notice, setNotice] = useState('');
  const [clearingDeals, setClearingDeals] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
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

  const removeDeal = async (d: Deal) => {
    try {
      const r = await api.deleteDeal(d.id);
      setDeals((list) => list.filter((x) => x.id !== d.id));
      if (d.message_id && !r.telegramDeleted) {
        setNotice('Đã xoá thông báo trên web, nhưng không xoá được tin Telegram (tin cũ hơn 48h hoặc đã bị xoá).');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không xoá được thông báo');
    }
  };

  const clearDeals = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      window.setTimeout(() => setConfirmClear(false), 4000);
      return;
    }
    setConfirmClear(false);
    setClearingDeals(true);
    try {
      const r = await api.deleteAllDeals();
      setDeals([]);
      const parts = [`Đã xoá ${r.removed} thông báo trên web`, `${r.telegramDeleted} tin Telegram`];
      if (r.telegramMissing > 0) {
        parts.push(`${r.telegramMissing} tin cũ hơn 48h không xoá được trong chat`);
      }
      if (r.noMessageId > 0) {
        parts.push(`${r.noMessageId} thông báo cũ không lưu liên kết tin nhắn`);
      }
      setNotice(`${parts.join(' · ')}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không xoá được thông báo');
    } finally {
      setClearingDeals(false);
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

  if (!WORKER_URL) {
    return (
      <div className="screen-center">
        <BrandMark big />
        <h1 className="screen-title">csgoprice</h1>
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
            <span className="brand-mark" aria-hidden="true" />
            <span className="brand-name">csgoprice</span>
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

        {notice && (
          <div className="banner banner-warn rise" style={riseVars(0)} role="status">
            <AlertIcon className="banner-icon" />
            <div className="banner-body">
              {notice}
              <div className="banner-actions">
                <button className="btn btn-ghost btn-sm" onClick={() => setNotice('')}>
                  Đóng
                </button>
              </div>
            </div>
          </div>
        )}

        {user?.delivery_error && (
          <div className="banner banner-warn rise" style={riseVars(0)} role="alert">
            <AlertIcon className="banner-icon" />
            <div className="banner-body">
              <strong>Bot không gửi được tin nhắn Telegram.</strong> {user.delivery_error}
              <div className="banner-actions">
                <a
                  className="btn btn-ghost btn-sm"
                  href={`https://t.me/${BOT_USERNAME}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  Mở @{BOT_USERNAME} và nhấn Start
                </a>
                <button className="btn btn-ghost btn-sm" onClick={() => void load()}>
                  Kiểm tra lại
                </button>
              </div>
            </div>
          </div>
        )}

        <section className="section rise" style={riseVars(1)}>
          <div className="section-head">
            <h2 className="section-title">Bộ lọc theo dõi</h2>
            <button className="btn btn-accent" onClick={openCreate}>
              + Tạo filter
            </button>
          </div>

          {filters.length === 0 ? (
            <div className="card">
              <div className="empty">
                <TuneIcon className="empty-icon" />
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
            <h2 className="section-title">Deals gần đây</h2>
            <div className="section-actions">
              {deals.length > 0 && (
                <button
                  className={`btn btn-sm ${confirmClear ? 'btn-danger confirming' : 'btn-ghost'}`}
                  onClick={() => void clearDeals()}
                  disabled={clearingDeals}
                  title="Xoá toàn bộ thông báo trên web và tin nhắn Telegram còn xoá được (dưới 48h)"
                >
                  {clearingDeals ? 'Đang xoá…' : confirmClear ? 'Chắc chắn xoá tất cả?' : 'Xoá tất cả'}
                </button>
              )}
              <button className="btn btn-ghost btn-sm" onClick={() => void load()}>
                Làm mới
              </button>
            </div>
          </div>

          {deals.length === 0 ? (
            <div className="card">
              <div className="empty">
                <SparkIcon className="empty-icon" />
                <p className="empty-text">
                  Chưa có deal nào được báo. Khi bot tìm thấy item khớp filter, chúng sẽ xuất hiện ở đây.
                </p>
              </div>
            </div>
          ) : (
            <div className="stack">
              {deals.map((d, i) => (
                <DealCard
                  key={d.id}
                  d={d}
                  currency={user?.currency ?? 'coin'}
                  style={riseVars(i)}
                  onRemove={() => void removeDeal(d)}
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

function initials(name: string): string {
  const clean = name.replace(/★|™/g, '').trim();
  const parts = clean.split(/\s+/);
  return parts.length > 1 ? `${parts[0][0]}${parts[1][0]}` : clean.slice(0, 2);
}

/* ---------- components ---------- */

function BrandMark({ big }: { big?: boolean }) {
  return (
    <span
      className="brand-mark"
      aria-hidden="true"
      style={big ? { width: 48, height: 48, borderRadius: 14 } : undefined}
    />
  );
}

function LoginScreen({ onLoggedIn, error }: { onLoggedIn: () => Promise<void>; error?: string }) {
  const [username, setUsername] = useState('');
  const [busy, setBusy] = useState(false);
  const [loginError, setLoginError] = useState('');
  const [notStarted, setNotStarted] = useState(false);

  const doLogin = async () => {
    const value = username.trim().replace(/^@+/, '');
    if (!value || busy) return;
    setBusy(true);
    setLoginError('');
    setNotStarted(false);
    try {
      const r = await api.login(value);
      setToken(r.token);
      await onLoggedIn();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'not_started') {
        setNotStarted(true);
      } else {
        setLoginError(err instanceof Error ? err.message : 'Đăng nhập thất bại');
      }
    } finally {
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void doLogin();
  };

  const shownError = loginError || error;
  const botUrl = BOT_USERNAME ? `https://t.me/${BOT_USERNAME}` : 'https://t.me';

  return (
    <div className="screen-center login-screen">
      <BrandMark big />
      <h1 className="screen-title">csgoprice</h1>
      <p className="login-sub">
        Nhập username Telegram để vào dashboard. Telegram chỉ cho bot nhắn tin với người đã mở bot và
        nhấn <b>/start</b> một lần.
      </p>

      <form className="login-form" onSubmit={submit}>
        <label className="sr-only" htmlFor="tg-username">
          Username Telegram
        </label>
        <div className="login-input-row">
          <span className="login-at" aria-hidden="true">
            @
          </span>
          <input
            id="tg-username"
            value={username}
            onChange={(e) => {
              setUsername(e.target.value.replace(/^@+/, ''));
              setNotStarted(false);
              setLoginError('');
            }}
            placeholder="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            disabled={busy}
          />
        </div>
        <button className="btn btn-accent btn-block" type="submit" disabled={busy || !username.trim()}>
          {busy ? 'Đang đăng nhập…' : 'Đăng nhập'}
        </button>
      </form>

      {shownError && (
        <p className="login-error" role="alert">
          {shownError}
        </p>
      )}

      {notStarted && (
        <div className="login-guide" role="status">
          <p className="login-guide-title">
            Tài khoản <b>@{username.trim().replace(/^@+/, '')}</b> chưa mở bot lần nào.
          </p>
          <ol className="login-guide-steps">
            <li>
              Mở Telegram và vào{' '}
              {BOT_USERNAME ? <b>@{BOT_USERNAME}</b> : 'bot của bạn'}.
            </li>
            <li>
              Nhấn nút <b>Start</b> (hoặc gửi <b>/start</b>).
            </li>
            <li>
              Quay lại đây và bấm <b>Kiểm tra lại</b>.
            </li>
          </ol>
          <div className="login-guide-actions">
            <a className="btn btn-accent btn-sm" href={botUrl} target="_blank" rel="noreferrer">
              Mở {BOT_USERNAME ? `@${BOT_USERNAME}` : 'Telegram'}
            </a>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void doLogin()}
              disabled={busy}
            >
              {busy ? 'Đang kiểm tra…' : 'Kiểm tra lại'}
            </button>
          </div>
        </div>
      )}

      {BOT_USERNAME && !notStarted && (
        <p className="login-hint">
          Chưa dùng bot lần nào? Mở{' '}
          <a href={botUrl} target="_blank" rel="noreferrer">
            @{BOT_USERNAME}
          </a>{' '}
          và nhấn <b>Start</b> (chỉ cần một lần). Nếu từng chặn bot, mở lại và nhấn Start để bật thông báo.
        </p>
      )}
    </div>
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
  onRemove,
}: {
  d: Deal;
  currency: string;
  style: CSSProperties;
  onRemove: () => void;
}) {
  const iconUrl = parseIconUrl(d);
  return (
    <div className="card deal-card rise" style={style}>
      <a
        className="deal-main"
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
      </a>
      <button
        className="deal-del"
        onClick={onRemove}
        aria-label={`Xoá thông báo ${d.market_name}`}
        title="Xoá thông báo này (kèm tin Telegram nếu còn xoá được)"
      >
        <TrashIcon />
      </button>
    </div>
  );
}

function describe(c: FilterConditions): string {
  const parts = [`giảm ≥ ${c.discountPctMin ?? 0}%`];
  if (c.priceMin != null || c.priceMax != null) parts.push(`giá ${c.priceMin ?? 0}-${c.priceMax ?? '∞'}`);
  if (c.categories?.length) parts.push(c.categories.join('/'));
  if (c.search) parts.push(`"${c.search}"`);
  return parts.join(' · ');
}

function defaultFilterName(d: Draft, c: FilterConditions): string {
  const parts: string[] = [];
  const skin = d.search.trim();
  if (skin) parts.push(skin);
  else if (d.categories.length > 0) parts.push(d.categories.join('/'));
  else parts.push('Mọi item');

  if (c.exteriors?.length) parts.push(c.exteriors.join('/'));
  if (c.floatMin != null || c.floatMax != null) parts.push(`float ${c.floatMin ?? 0}–${c.floatMax ?? 1}`);
  if (c.stattrak === 'yes') parts.push('StatTrak');
  if (c.stattrak === 'no') parts.push('không StatTrak');
  if (c.hasStickers === 'yes') parts.push('có sticker');
  if (c.hasStickers === 'no') parts.push('không sticker');
  parts.push(`giảm ≥ ${c.discountPctMin}%`);
  if (c.priceMin != null || c.priceMax != null) {
    parts.push(`giá ${c.priceMin ?? 0}–${c.priceMax ?? '∞'} coin`);
  }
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
      const payload = { name: d.name.trim() || defaultFilterName(d, conditions), conditions };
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

function TrashIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10.5 11v4.5M13.5 11v4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
