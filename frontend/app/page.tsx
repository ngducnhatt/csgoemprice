'use client';

import {
    useCallback,
    useEffect,
    useRef,
    useState,
    type CSSProperties,
    type FormEvent,
} from 'react';
import {
    api,
    ApiError,
    getToken,
    setToken,
    type Currency,
    type Filter,
    type FilterConditions,
    type User,
} from '../lib/api';
import Sheet from '../components/Sheet';
import {
    SegmentedControl,
    Switch,
    type SegmentOption,
} from '../components/controls';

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

const WORKER_URL = process.env.NEXT_PUBLIC_WORKER_URL || '';
const BOT_USERNAME = process.env.NEXT_PUBLIC_TELEGRAM_BOT_USERNAME || '';

type FilterTab = 'all' | 'on' | 'off';
const STATUS_OPTIONS: SegmentOption<FilterTab>[] = [
    { value: 'all', label: 'Tất cả' },
    { value: 'on', label: 'Đang bật' },
    { value: 'off', label: 'Đang tắt' },
];
type View = 'filters' | 'settings';
const VIEWS: { key: View; label: string }[] = [
    { key: 'filters', label: 'Bộ lọc' },
    { key: 'settings', label: 'Cài đặt' },
];

export default function Home() {
    const [authed, setAuthed] = useState(false);
    const [checking, setChecking] = useState(true);
    const [user, setUser] = useState<User | null>(null);
    const [filters, setFilters] = useState<Filter[]>([]);
    // Ref đồng bộ với `filters`: 2 lần bấm liên tiếp đọc được trạng thái mới nhất ngay lập tức.
    const filtersRef = useRef<Filter[]>([]);
    const writeQueue = useRef(new Map<string, Promise<void>>());
    const [error, setError] = useState('');
    const [unlinking, setUnlinking] = useState(false);
    const [confirmUnlink, setConfirmUnlink] = useState(false);
    const [tab, setTab] = useState<FilterTab>('all');
    const [view, setView] = useState<View>('filters');
    const [q, setQ] = useState('');
    const [sheetOpen, setSheetOpen] = useState(false);
    const [editingFilter, setEditingFilter] = useState<Filter | null>(null);

    const setFilterList = useCallback((next: Filter[]) => {
        filtersRef.current = next;
        setFilters(next);
    }, []);

    const load = useCallback(async () => {
        if (!getToken()) return;
        setError('');
        try {
            const [me, fs] = await Promise.all([api.me(), api.filters()]);
            setUser(me.user);
            setFilterList(fs.filters);
            setAuthed(true);
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Lỗi tải dữ liệu');
        }
    }, [setFilterList]);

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
    };

    // Xếp hàng ghi theo từng filter: request cùng filter chạy tuần tự (trạng thái cuối
    // luôn khớp lần bấm cuối), filter khác nhau chạy song song. Lỗi -> đồng bộ lại từ server.
    const enqueueWrite = (ids: string[], job: () => Promise<unknown>) => {
        const run: Promise<void> = Promise.all(
            ids.map((id) => writeQueue.current.get(id) ?? Promise.resolve()),
        )
            .then(job)
            .then(() => undefined)
            .catch(async (e: unknown) => {
                await load();
                setError(e instanceof Error ? e.message : 'Lỗi');
            });
        ids.forEach((id) => writeQueue.current.set(id, run));
    };

    const toggleFilter = (f: Filter) => {
        const cur = filtersRef.current.find((x) => x.id === f.id);
        if (!cur) return;
        const next = cur.is_active ? 0 : 1;
        setFilterList(
            filtersRef.current.map((x) => (x.id === f.id ? { ...x, is_active: next } : x)),
        );
        enqueueWrite([f.id], () => api.updateFilter(f.id, { is_active: next }));
    };

    const changeCurrency = (currency: Currency) => {
        setUser((u) => (u ? { ...u, currency } : u));
        enqueueWrite(['currency'], () => api.updateMe({ currency }));
    };

    const removeFilter = (f: Filter) => {
        setFilterList(filtersRef.current.filter((x) => x.id !== f.id));
        enqueueWrite([f.id], () => api.deleteFilter(f.id));
    };

    // Ngắt kết nối bot: server bỏ chat_id, nên sau đó đăng xuất ngay.
    const unlinkBot = async () => {
        if (!confirmUnlink) {
            setConfirmUnlink(true);
            window.setTimeout(() => setConfirmUnlink(false), 4000);
            return;
        }
        setConfirmUnlink(false);
        setUnlinking(true);
        try {
            await api.unlink();
            logout();
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Không ngắt được kết nối bot');
        } finally {
            setUnlinking(false);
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
                <h1 className="screen-title">csgoemprice</h1>
                <p>
                    Thiếu biến môi trường <code>NEXT_PUBLIC_WORKER_URL</code>.
                    Tạo file <code>.env.local</code> rồi khởi động lại.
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

    const activeCount = filters.filter((f) => f.is_active).length;
    const allOn = filters.length > 0 && activeCount === filters.length;
    const query = q.trim().toLowerCase();
    const shownFilters = filters
        .filter((f) =>
            tab === 'all' ? true : tab === 'on' ? !!f.is_active : !f.is_active,
        )
        .filter((f) => !query || f.name.toLowerCase().includes(query));

    const toggleAll = () => {
        const cur = filtersRef.current;
        const next = cur.length > 0 && cur.every((f) => f.is_active) ? 0 : 1;
        setFilterList(cur.map((f) => ({ ...f, is_active: next })));
        enqueueWrite(
            cur.map((f) => f.id),
            () => api.batchUpdateFilters(cur.map((f) => ({ id: f.id, is_active: next }))),
        );
    };

    return (
        <div className="app">
            <div className="xshell">
                <header className="xhead">
                    <div className="xhead-brand">
                        <img
                            className="brand-mark"
                            src="/csgoempire-logo.svg"
                            alt="CSGOEmpire"
                        />
                        <span className="brand-name">csgoemprice</span>
                    </div>
                    <div className="xhead-actions">
                        {user?.username && (
                            <span className="user-chip">@{user.username}</span>
                        )}
                        <button
                            className="icon-btn"
                            onClick={logout}
                            aria-label="Đăng xuất"
                            title="Đăng xuất"
                        >
                            <LogoutIcon />
                        </button>
                    </div>
                </header>

                <nav className="xtabs" role="tablist" aria-label="Mục">
                    {VIEWS.map((v) => (
                        <button
                            key={v.key}
                            type="button"
                            role="tab"
                            aria-selected={view === v.key}
                            className={`xtab${view === v.key ? ' active' : ''}`}
                            onClick={() => setView(v.key)}
                        >
                            {v.label}
                        </button>
                    ))}
                </nav>

                <main className="xmain">
                    {error && (
                        <div
                            className="banner banner-error rise"
                            style={riseVars(0)}
                            role="alert"
                        >
                            <AlertIcon className="banner-icon" />
                            <div className="banner-body">
                                {error}
                                <div className="banner-actions">
                                    <button
                                        className="btn btn-ghost btn-sm"
                                        onClick={() => setError('')}
                                    >
                                        Đóng
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {user?.delivery_error && (
                        <div
                            className="banner banner-warn rise"
                            style={riseVars(0)}
                            role="alert"
                        >
                            <AlertIcon className="banner-icon" />
                            <div className="banner-body">
                                <strong>
                                    Bot không gửi được tin nhắn Telegram.
                                </strong>{' '}
                                {user.delivery_error}
                                <div className="banner-actions">
                                    <a
                                        className="btn btn-ghost btn-sm"
                                        href={`https://t.me/${BOT_USERNAME}`}
                                        target="_blank"
                                        rel="noreferrer"
                                    >
                                        Mở @{BOT_USERNAME} và nhấn Start
                                    </a>
                                    <button
                                        className="btn btn-ghost btn-sm"
                                        onClick={() => void load()}
                                    >
                                        Kiểm tra lại
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {view === 'filters' ? (
                        <>
                            <div className="xsearch">
                                <SearchIcon className="xsearch-icon" />
                                <input
                                    value={q}
                                    onChange={(e) => setQ(e.target.value)}
                                    placeholder="Tìm filter theo tên…"
                                    aria-label="Tìm filter"
                                />
                            </div>

                            <div className="xbar">
                                <SegmentedControl
                                    options={STATUS_OPTIONS}
                                    value={tab}
                                    onChange={setTab}
                                />
                                <button
                                    className="btn btn-outline btn-sm"
                                    onClick={openCreate}
                                >
                                    <PlusIcon className="xbtn-icon" />
                                    Tạo filter
                                </button>
                            </div>

                            <div className="xsummary">
                                <span>
                                    {activeCount} of {filters.length} đang bật
                                </span>
                                <span className="xsummary-toggle">
                                    Bật tất cả
                                    <Switch
                                        checked={allOn}
                                        onChange={() => void toggleAll()}
                                    />
                                </span>
                            </div>

                            <div className="xsection-label">Tất cả filter</div>

                            {shownFilters.length === 0 ? (
                                <div className="xempty">
                                    <TuneIcon className="empty-icon" />
                                    <p className="empty-text">
                                        {filters.length === 0
                                            ? 'Chưa có filter nào. Tạo filter đầu tiên để bot báo mỗi khi có item giá tốt.'
                                            : 'Không có filter nào khớp.'}
                                    </p>
                                    {filters.length === 0 && (
                                        <button
                                            className="btn btn-accent btn-sm"
                                            onClick={openCreate}
                                        >
                                            + Tạo filter đầu tiên
                                        </button>
                                    )}
                                </div>
                            ) : (
                                <div className="xlist">
                                    {shownFilters.map((f, i) => (
                                        <FilterRow
                                            key={f.id}
                                            f={f}
                                            style={riseVars(i)}
                                            onToggle={() =>
                                                void toggleFilter(f)
                                            }
                                            onRemove={() =>
                                                void removeFilter(f)
                                            }
                                            onEdit={() => openEdit(f)}
                                        />
                                    ))}
                                </div>
                            )}
                        </>
                    ) : (
                        <div className="xsettings">
                            <section className="xcard2">
                                <h3>Tiền tệ hiển thị</h3>
                                <SegmentedControl
                                    options={CURRENCIES}
                                    value={user?.currency ?? 'coin'}
                                    onChange={changeCurrency}
                                />
                                <p>
                                    Áp dụng cho thông báo về sau. Thông báo đã
                                    gửi giữ nguyên tiền tệ lúc gửi.
                                </p>
                            </section>

                            <section className="xcard2">
                                <h3>Thông báo Telegram</h3>
                                <p>
                                    Bot gửi deal qua{' '}
                                    {BOT_USERNAME
                                        ? `@${BOT_USERNAME}`
                                        : 'Telegram'}
                                    . Ngắt kết nối để bot không gửi thông báo nữa;
                                    filter được giữ lại và bạn có thể /start lại
                                    bất cứ lúc nào.
                                </p>
                                <button
                                    className={`btn btn-sm ${confirmUnlink ? 'btn-danger confirming' : 'btn-outline'}`}
                                    onClick={() => void unlinkBot()}
                                    disabled={unlinking}
                                >
                                    {unlinking
                                        ? 'Đang ngắt…'
                                        : confirmUnlink
                                          ? 'Chắc chắn ngắt?'
                                          : 'Ngắt kết nối bot'}
                                </button>
                            </section>
                        </div>
                    )}
                </main>
            </div>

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

/* ---------- components ---------- */

function BrandMark({ big }: { big?: boolean }) {
    return (
        <img
            className="brand-mark"
            src="/csgoempire-logo.svg"
            alt="CSGOEmpire"
            style={big ? { width: 48, height: 48 } : undefined}
        />
    );
}

function LoginScreen({
    onLoggedIn,
    error,
}: {
    onLoggedIn: () => Promise<void>;
    error?: string;
}) {
    const [username, setUsername] = useState('');
    const [busy, setBusy] = useState(false);
    const [loginError, setLoginError] = useState('');
    const [deepLink, setDeepLink] = useState('');
    const [challengeNonce, setChallengeNonce] = useState('');
    const turnstileRef = useRef<HTMLDivElement>(null);
    const [turnstileToken, setTurnstileToken] = useState('');

    useEffect(() => {
        if (!challengeNonce) return;
        let stopped = false;
        const poll = async () => {
            try {
                const result = await api.pollLoginChallenge(challengeNonce);
                if (stopped || result.status !== 'verified' || !result.token) return;
                stopped = true;
                setToken(result.token);
                await onLoggedIn();
            } catch {
                // Retry on the next interval; the challenge remains valid for 5 minutes.
            }
        };
        void poll();
        const timer = window.setInterval(() => void poll(), 2000);
        return () => {
            stopped = true;
            window.clearInterval(timer);
        };
    }, [challengeNonce, onLoggedIn]);

    const resetTurnstile = () => {
        if (turnstileRef.current && (window as any).turnstile) {
            (window as any).turnstile.reset(turnstileRef.current);
            setTurnstileToken('');
        }
    };

    const doLogin = async () => {
        const value = username.trim().replace(/^@+/, '');
        if (!value || busy) return;
        
        const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
        if (turnstileSiteKey && !turnstileToken) {
            setLoginError('Vui lòng hoàn tất xác minh Turnstile');
            return;
        }
        
        setBusy(true);
        setLoginError('');
        try {
            const r = await api.createLoginChallenge(value, turnstileToken);
            setDeepLink(r.deepLink);
            setChallengeNonce(r.nonce);
        } catch (err) {
            if (err instanceof ApiError && err.code === 'not_started') {
                window.location.href = `/connect?u=${encodeURIComponent(value)}`;
                return;
            }
            setLoginError(
                err instanceof Error ? err.message : 'Không tạo được yêu cầu đăng nhập',
            );
            resetTurnstile();
        } finally {
            setBusy(false);
        }
    };

    const submit = (e: FormEvent) => {
        e.preventDefault();
        void doLogin();
    };

    const onTurnstileVerify = (token: string) => {
        setTurnstileToken(token);
    };

    const shownError = loginError || error;
    const botUrl = BOT_USERNAME
        ? `https://t.me/${BOT_USERNAME}`
        : 'https://t.me';
    const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
    const hasTurnstile = !!turnstileSiteKey;

    return (
        <div className="auth-page">
            <div className="login-card">
                <BrandMark big />
                <h1 className="screen-title">csgoemprice</h1>
                <p className="login-sub">
                    Nhập username Telegram, sau đó mở deep-link và nhấn <b>Start</b>
                    để xác nhận bạn là chủ tài khoản.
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

                    {hasTurnstile && (
                        <div className="turnstile-wrapper">
                            <div
                                ref={turnstileRef}
                                className="cf-turnstile"
                                data-sitekey={turnstileSiteKey}
                                data-callback={onTurnstileVerify}
                                data-expired-callback={resetTurnstile}
                                data-error-callback={resetTurnstile}
                            />
                        </div>
                    )}

                    <button
                        className="btn btn-accent btn-block"
                        type="submit"
                        disabled={busy || !username.trim() || (hasTurnstile && !turnstileToken)}
                    >
                        {busy ? 'Đang tạo liên kết…' : 'Tạo liên kết xác nhận'}
                    </button>
                </form>

                {deepLink && (
                    <div className="login-hint">
                        <p>Mở liên kết này trong Telegram và nhấn Start. Trang sẽ tự đăng nhập sau khi xác nhận.</p>
                        <a className="btn btn-accent btn-block" href={deepLink} target="_blank" rel="noreferrer">
                            Mở Telegram để xác nhận
                        </a>
                    </div>
                )}

                {shownError && (
                    <p className="login-error" role="alert">
                        {shownError}
                    </p>
                )}

                {BOT_USERNAME && (
                    <p className="login-hint">
                        Chưa dùng bot lần nào? Mở{' '}
                        <a href={botUrl} target="_blank" rel="noreferrer">
                            @{BOT_USERNAME}
                        </a>{' '}
                        và nhấn <b>Start</b> (chỉ cần một lần). Nếu từng chặn
                        bot, mở lại và nhấn Start để bật thông báo.
                    </p>
                )}
            </div>
        </div>
    );
}

function FilterRow({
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
            className={`xrow rise${f.is_active ? '' : ' is-off'}`}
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
            <span className="xrow-icon" aria-hidden="true">
                {firstLetter(f.name)}
            </span>
            <div className="xrow-info">
                <div className="xrow-name">{f.name}</div>
                <div className="xrow-meta">
                    {describe(f.conditions)}
                    {!f.is_active && ' · đang tắt'}
                </div>
            </div>
            <div
                className="xrow-actions"
                onClick={(e) => e.stopPropagation()}
                onKeyDown={(e) => e.stopPropagation()}
            >
                <button
                    className={`icon-btn danger${confirming ? ' confirming' : ''}`}
                    onClick={handleDelete}
                    aria-label={
                        confirming ? 'Xác nhận xoá filter' : 'Xoá filter'
                    }
                    title="Xoá filter"
                >
                    {confirming ? 'Xoá?' : <TrashIcon />}
                </button>
                <Switch checked={!!f.is_active} onChange={onToggle} />
            </div>
        </div>
    );
}

function firstLetter(name: string): string {
    const clean = name.replace(/[^\p{L}\p{N}]/gu, '').trim();
    return (clean.charAt(0) || '#').toUpperCase();
}

function describe(c: FilterConditions): string {
    const parts = [`giảm ≥ ${c.discountPctMin ?? 0}%`];
    if (c.priceMin != null || c.priceMax != null)
        parts.push(`giá ${c.priceMin ?? 0}-${c.priceMax ?? '∞'}`);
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
    if (c.floatMin != null || c.floatMax != null)
        parts.push(`float ${c.floatMin ?? 0}–${c.floatMax ?? 1}`);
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
    const numToStr = (n: number | null | undefined): string =>
        n == null || !Number.isFinite(n) ? '' : String(n);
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
            api.searchItems(q)
                .then((r) => {
                    if (seq !== searchSeq.current) return;
                    setSuggestions(r.items);
                    setActiveIdx(-1);
                    if (searchFocused.current && r.items.length > 0) {
                        const rect =
                            searchWrapRef.current?.getBoundingClientRect();
                        setDropUp(
                            !!rect && window.innerHeight - rect.bottom < 300,
                        );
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

    const set = (k: keyof Draft, v: string | string[]) =>
        setD((p) => ({ ...p, [k]: v }));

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
            const payload = {
                name: d.name.trim() || defaultFilterName(d, conditions),
                conditions,
            };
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
                    <input
                        value={d.name}
                        onChange={(e) => set('name', e.target.value)}
                        placeholder="vd: Dao rẻ 20%"
                    />
                </div>

                {/* Hàng 2 — danh mục */}
                <div className="fb-block">
                    <h3 className="fb-section-title">Danh mục</h3>
                    <div className="fb-chips">
                        {CATEGORIES.map((c) => (
                            <span
                                key={c}
                                className={`chip ${d.categories.includes(c) ? 'on' : ''}`}
                                onClick={() =>
                                    set('categories', toggle(d.categories, c))
                                }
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
                                if (suggestions.length > 0)
                                    setSuggestOpen(true);
                            }}
                            onBlur={() => {
                                searchFocused.current = false;
                                window.setTimeout(
                                    () => setSuggestOpen(false),
                                    120,
                                );
                            }}
                            onKeyDown={(e) => {
                                if (!suggestOpen || suggestions.length === 0)
                                    return;
                                if (e.key === 'ArrowDown') {
                                    e.preventDefault();
                                    setActiveIdx(
                                        (i) => (i + 1) % suggestions.length,
                                    );
                                } else if (e.key === 'ArrowUp') {
                                    e.preventDefault();
                                    setActiveIdx(
                                        (i) =>
                                            (i - 1 + suggestions.length) %
                                            suggestions.length,
                                    );
                                } else if (
                                    e.key === 'Enter' &&
                                    activeIdx >= 0
                                ) {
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
                            <ul
                                className={`suggest-list${dropUp ? ' up' : ''}`}
                                role="listbox"
                            >
                                {suggestions.map((name, i) => (
                                    <li key={name}>
                                        <button
                                            type="button"
                                            role="option"
                                            aria-selected={i === activeIdx}
                                            className={`suggest-item${i === activeIdx ? ' on' : ''}`}
                                            onMouseDown={(e) =>
                                                e.preventDefault()
                                            }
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
                            <input
                                value={d.discount}
                                onChange={(e) =>
                                    set('discount', e.target.value)
                                }
                            />
                        </div>
                    </div>
                    <div className="field">
                        <label>Giá min</label>
                        <input
                            value={d.priceMin}
                            onChange={(e) => set('priceMin', e.target.value)}
                            placeholder="0"
                        />
                    </div>
                    <div className="field">
                        <label>Giá max</label>
                        <input
                            value={d.priceMax}
                            onChange={(e) => set('priceMax', e.target.value)}
                            placeholder="∞"
                        />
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
                                    onClick={() =>
                                        set('exteriors', toggle(d.exteriors, c))
                                    }
                                >
                                    {c}
                                </span>
                            ))}
                        </div>
                    </div>
                    <div className="field">
                        <label>Float min</label>
                        <input
                            value={d.floatMin}
                            onChange={(e) => set('floatMin', e.target.value)}
                            placeholder="0.00"
                        />
                    </div>
                    <div className="field">
                        <label>Float max</label>
                        <input
                            value={d.floatMax}
                            onChange={(e) => set('floatMax', e.target.value)}
                            placeholder="0.25"
                        />
                    </div>
                    <div className="field">
                        <label>StatTrak</label>
                        <select
                            value={d.stattrak}
                            onChange={(e) => set('stattrak', e.target.value)}
                        >
                            <option value="any">Bất kỳ</option>
                            <option value="yes">Có</option>
                            <option value="no">Không</option>
                        </select>
                    </div>
                    <div className="field">
                        <label>Sticker</label>
                        <select
                            value={d.hasStickers}
                            onChange={(e) => set('hasStickers', e.target.value)}
                        >
                            <option value="any">Bất kỳ</option>
                            <option value="yes">Có</option>
                            <option value="no">Không</option>
                        </select>
                    </div>
                </div>
            </div>

            <div className="fb-footer">
                <button
                    className="btn btn-accent btn-block"
                    onClick={() => void save()}
                    disabled={saving}
                >
                    {saving
                        ? 'Đang lưu…'
                        : initial
                          ? 'Lưu thay đổi'
                          : 'Lưu filter'}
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
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
        >
            <circle
                cx="12"
                cy="12"
                r="9"
                stroke="currentColor"
                strokeWidth="1.6"
            />
            <path
                d="M12 7.5v5.5"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
            />
            <circle cx="12" cy="16.4" r="1.05" fill="currentColor" />
        </svg>
    );
}

function TuneIcon({ className }: { className?: string }) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
        >
            <path
                d="M4 7h16M4 17h16M8 4v6M16 14v6M12 11v9"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
            />
        </svg>
    );
}

function SearchIcon({ className }: { className?: string }) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
        >
            <circle
                cx="11"
                cy="11"
                r="6.5"
                stroke="currentColor"
                strokeWidth="1.8"
            />
            <path
                d="M20 20l-4.2-4.2"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
            />
        </svg>
    );
}

function PlusIcon({ className }: { className?: string }) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
        >
            <path
                d="M12 5v14M5 12h14"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
            />
        </svg>
    );
}

function TrashIcon({ className }: { className?: string }) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
        >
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

function LogoutIcon({ className }: { className?: string }) {
    return (
        <svg
            className={className}
            viewBox="0 0 24 24"
            fill="none"
            aria-hidden="true"
        >
            <path
                d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4M10 16l-4-4 4-4M6 12h10"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}
