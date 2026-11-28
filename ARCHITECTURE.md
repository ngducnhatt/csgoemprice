# Kiến trúc hệ thống theo dõi giá CSGOEmpire → Telegram

## 1. Mục tiêu

Theo dõi danh sách skin trên `https://csgoempire.com/withdraw/steam/market`. Khi có **item mới xuất hiện** với **giá thấp hơn "Recommended price"** (hoặc khớp filter người dùng), gửi cảnh báo qua Telegram.

Đặc điểm:
- **Cloudflare Worker poll trực tiếp 24/7** (đã xác minh endpoint hoạt động — không bị chặn như lo ngại ban đầu).
- **Chrome extension chỉ là phụ trợ** (fallback/setup, không phải nguồn dữ liệu chính).
- **Bot Telegram mở công khai** — ai cũng có thể `/start`.
- **Đa tiền tệ hiển thị**: coin / USD / EUR / GBP.
- **Dashboard web (Vercel)** quản lý filter.

Stack: **Cloudflare Workers + D1 + Telegram Bot + Vercel (Next.js)** (+ Chrome Extension tuỳ chọn).

## 1.1 Cấu trúc repo

```
backend/    Cloudflare Worker: src/ (fetch, cron, card, Telegram, REST API), schema.sql, wrangler.toml
frontend/   Next.js dashboard trên Vercel: app/, components/, lib/
```

Worker deploy từ `backend/` (`cd backend && npx wrangler deploy`); Vercel dùng **Root Directory = `frontend`**.

---

## 2. Nguồn dữ liệu — ĐÃ XÁC MINH

Endpoint nội bộ của trang (mò từ bundle JS + đã gọi thử thành công):

```
GET https://csgoempire.com/api/v2/trading/items
```

### Header bắt buộc
```
x-empire-device-identifier: <uuid cố định>
x-env-class: main
User-Agent: <giống trình duyệt>
Accept: application/json
Origin: https://csgoempire.com
Referer: https://csgoempire.com/withdraw/steam/market
```
> Thiếu header này → trả trang "IP or Country blocked". Đủ header → trả JSON 200 bình thường.

### Phân trang
- `page` (bắt buộc), `per_page` (mặc định 80, có thể tăng).
- Response có `total` (bị cap ~10.000), `last_page`, `data[]`.

### Endpoint phụ: tỷ giá (cho đa tiền tệ)
```
GET https://csgoempire.com/api/v2/metadata/exchange-rates
```
→ `{ base:"EUR", rates:{ EUR:1, USD:1.0975, GBP:0.83755, …, CSGOEMPIRE_COIN:1.7866422 } }`. Dùng để đổi coin→USD/EUR/GBP (xem §5).

### Filter params (tên chính xác, đã test)
| Ý nghĩa | Param | Ghi chú |
|---|---|---|
| **Giảm giá** | `price_max_above` | item có `above_recommended_price <= X`. `-15` → ~811 item; `-30` → ~249 item |
| Tìm kiếm | `search` | cap `total` ở 10.000 (nên search **client-side**) |
| Giá | `price_min`, `price_max` | |
| Float | `wear_min`, `wear_max`, `wear_names` | |
| StatTrak | `stattrak` | `yes` / `no` / `any` |
| Sticker | `has_stickers` | `yes` / `no` / `any` |
| Commodity | `commodity` | `yes` / `no` / `any` |
| Đấu giá | `auction` | `all_items` / `auctions_only` / `non_auctions_only` / `skin_balance_eligible` |
| Thời gian giao | `delivery_time_long_max` | |
| Fade/Blue % | `fade_min/max`, `blue_min/max` | |

> `sort`/`order`: giá trị đúng chưa xác định (tên tôi thử bị 422) — **không cần**, ta tự sort client-side.

### Mô hình item (trường thật, đã xác minh)
> **Đơn vị giá:** API CSGOEmpire trả giá theo **1/100 coin** (vd `market_value: 24` = `0.24 coin`).
> Worker chuẩn hoá ngay tại biên fetch (`toCoins()` trong `src/csgoempire.ts`), nên mọi nơi phía sau
> (matcher, render card, Telegram, dashboard) đều dùng đơn vị coin thật.

```jsonc
{
  "id": 369927949,                 // id listing — dùng làm item_key để dedup
  "market_name": "AK-47 | Redline (Field-Tested)",  // tên đầy đủ (exterior nằm trong tên)
  "market_value": 12.34,           // giá hiện tại (coin)
  "suggested_price": 15.00,        // giá tham chiếu / Recommended
  "above_recommended_price": -17.5,// % chênh lệch; ÂM = thấp hơn Recommended (DEAL)
  "type": "Mil-Spec Grade Rifle",  // danh mục nằm trong chuỗi này (Knife/Gloves/Rifle/Container/Sticker…)
  "wear": 0.246,                   // float
  "wear_name": "Field-Tested",     // exterior (đôi khi null → parse từ market_name)
  "price_is_unreliable": false,
  "is_commodity": false,
  "can_be_bought_with_skin_balance": false,
  "auction_highest_bid": null, "auction_highest_bidder": null,
  "auction_number_of_bids": 0, "auction_ends_at": 1795738972,
  "published_at": "2026-11-27T00:22:53Z",   // thời điểm list
  "icon_url": "…", "name_color": "4b69ff",
  "stickers": [], "keychains": [],
  "fade_percentage": null, "blue_percentage": null, "has_inspect_data": false,
  "depositor_stats": { /* thông tin người bán */ }
}
```

### "Deal" = gì?
- **`above_recommended_price < 0`** → giá đang **thấp hơn Recommended price** (càng âm càng rẻ).
- Đây đúng là chỉ số trang dùng cho mục "Best Deals".
- Phần trăm giảm giá hiển thị ≈ `-above_recommended_price` (vd `-25.23` ≈ giảm 25% so với Recommended).
- `suggested_price` là giá tham chiếu để hiển thị "Recommended price".

---

## 3. Kiến trúc tổng thể

```
                     ┌──────────────────────────────┐
                     │ CSGOEmpire REST API          │
                     │ GET /api/v2/trading/items    │
                     └──────────────▲───────────────┘
                                    │ poll 3–5 phút (Cron) — chỉ lấy deals
┌───────────────────────────────────┴─────────────────────────────────────┐
│                        Cloudflare Worker (bộ não)                       │
│  /cron ─▶ Fetcher (price_max_above) ─▶ diff item mới ─▶ Matcher ─▶ send │
│  /telegram (bot webhook)    /api/* (REST cho web)    /ingest (extension)│
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ binding
                        ┌───────▼────────┐
                        │   D1 (SQLite)  │ users·filters·notifications·login_requests·meta
                        └───────┬────────┘
                                │ /api/*
                        ┌───────▼───────────────────────┐
                        │ Vercel (Next.js) Dashboard    │ QR login (t.me deep-link)
                        └───────────────────────────────┘

  Telegram user ◀── sendMessage (deal) ── Worker
  Telegram user ──▶ /start, /help, /link ──▶ Worker webhook

  (tuỳ chọn) Chrome Extension ──▶ POST /ingest (fallback khi Worker bị chặn/sự cố)
```

**Nguyên tắc:**
- **Worker là nguồn poll chính 24/7.** Extension chỉ là **fallback** (nếu sau này endpoint bị chặn lại, extension chạy trên IP/cookie người dùng sẽ góp dữ liệu).
- D1 = nguồn dữ liệu duy nhất. Identity duy nhất = `telegram_user_id`.

---

## 4. Chiến lược poll (hiệu quả, không quét 10.000 item)

1. Cron mỗi 3–5 phút.
2. **Chỉ fetch "deals"**: dùng `price_max_above` = ngưỡng giảm giá nhỏ nhất mà mọi user quan tâm (vd `-5` = item giảm ≥5%). Kết quả chỉ vài trăm → vài nghìn item thay vì 10.000.
   - Nếu mọi filter đều có ngưỡng giảm giá ≥ X%, đặt `price_max_above = -X`.
   - Nếu có user muốn "mọi item dưới Recommended", đặt `price_max_above = 0` (toàn bộ item ≤ Recommended).
3. Phân trang với `per_page` lớn (test max, ~100) đến khi hết (hoặc cap số trang an toàn).
4. Chuẩn hoá item, lấy `id` làm `item_key`.
5. **Diff item mới** với `seen_items`:
   - **Lần chạy đầu = baseline**: ghi toàn bộ `id` hiện tại, **không** gửi thông báo (tránh bùng nổ).
6. Với mỗi item mới, đánh giá **local** từng filter (`matchItem`). Category/exterior/search làm client-side (không có param category cho vũ khí; search server bị cap).
7. Gom `(user, item)` khớp → đổi tiền tệ → gửi `sendMessage` tuần tự (delay ~50ms).
8. Ghi `seen_items` + `notifications`. (Tuỳ chọn) lưu snapshot deals vào KV cho dashboard.

### Chống spam — "chỉ báo item mới xuất hiện"
- `seen_items` là tập **toàn cục** theo `id`. Item mới = `id` chưa có.
- Dọn row `last_seen_at` cũ hơn ~24h → item biến mất rồi xuất hiện lại sau 24h được coi là "mới" lại.
- Item đang rẻ **không** bị báo lặp lại mỗi lần quét.

---

## 5. Tiền tệ (coin / USD / EUR / GBP) — dùng tỷ giá của chính CSGOEmpire

- Lưu giá **gốc bằng coin**; tiền tệ chỉ là **hiển thị**.
- Tỷ giá lấy từ chính trang web (trang tự quyết định):
  `GET https://csgoempire.com/api/v2/metadata/exchange-rates`
  trả về `{ base: "EUR", rates: { EUR:1, USD:1.0975, GBP:0.83755, …, CSGOEMPIRE_COIN:1.7866422 } }`.
- **Công thức chuyển đổi** (giống hàm convert của site):
  ```
  amount_target = amount_coin / rates.CSGOEMPIRE_COIN * rates[target]
  ```
  Hiện tại: **1 coin ≈ $0.614 / €0.560 / £0.469**.
- Caching: fetch `exchange-rates` 1 lần/ngày bằng cron, lưu vào D1 `fx_rates` (dùng trường `lastUpdate` để biết khi nào cần refresh).
- Mỗi user chọn `currency` (coin/usd/eur/gbp) qua `/settings` hoặc dashboard. **Không cần API FX bên ngoài.**

---

## 6. Schema D1

```sql
CREATE TABLE users (
  telegram_user_id INTEGER PRIMARY KEY,
  username         TEXT,
  chat_id          INTEGER NOT NULL,
  currency         TEXT DEFAULT 'coin',   -- coin | usd | eur | gbp
  ingest_token     TEXT UNIQUE,           -- (extension fallback) token per-user
  last_ingest_at   TEXT,
  is_active        INTEGER DEFAULT 1,
  is_admin         INTEGER DEFAULT 0,
  created_at       TEXT DEFAULT (datetime('now'))
);

CREATE TABLE filters (
  id         TEXT PRIMARY KEY,          -- uuid v4
  user_id    INTEGER NOT NULL REFERENCES users(telegram_user_id),
  name       TEXT,
  conditions TEXT NOT NULL,             -- JSON (§7)
  is_active  INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE seen_items (
  item_key      TEXT PRIMARY KEY,       -- id listing
  market_name   TEXT,
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL
);

CREATE TABLE notifications (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id           INTEGER NOT NULL,
  filter_id         TEXT,
  item_key          TEXT,
  market_name       TEXT,
  market_value      REAL,
  suggested_price   REAL,
  above_recommended_price REAL,
  currency          TEXT,
  payload           TEXT,
  created_at        TEXT DEFAULT (datetime('now'))
);

CREATE TABLE fx_rates (
  base       TEXT, currency TEXT, rate REAL, updated_at TEXT,
  PRIMARY KEY (base, currency)
);

CREATE INDEX idx_filters_user    ON filters(user_id, is_active);
CREATE INDEX idx_notifications_u ON notifications(user_id, created_at);
CREATE INDEX idx_seen_items_ts   ON seen_items(last_seen_at);
```

---

## 7. Cấu trúc `conditions` + `matchItem`

Lưu JSON trong cột `conditions`:

```jsonc
{
  "discountPctMin": 12,           // above_recommended_price <= -12; gợi ý sẵn: 0 / 6 / 12 + tùy chỉnh
  "priceMin": 0, "priceMax": 500, // coin
  "categories": ["Knife","Rifle"],// derive từ trường `type`
  "exteriors": ["FN","MW"],       // derive từ market_name / wear / wear_name
  "stattrak": "any",              // any | yes | no
  "floatMin": 0.0, "floatMax": 0.25,
  "search": "AK-47",              // substring trên market_name (client-side)
  "hasStickers": "any",
  "auction": "all_items"
}
```

Quy tắc khớp (`matchItem`):
- `discountPctMin`: `above_recommended_price <= -discountPctMin`. UI gợi ý sẵn **0% / 6% / 12% + nhập tùy chỉnh**.
- Bỏ qua item `price_is_unreliable == true` hoặc `market_value <= 0`.
- `categories`: parse từ `type` (chứa "Knife", "Gloves", "Rifle", "Pistol", "Sniper Rifle", "SMG", "Shotgun", "Machinegun", "Container", "Sticker", "Agent", "Music Kit"…).
- `exteriors`: map float→exterior (`FN ≤ 0.07 < MW ≤ 0.15 < FT ≤ 0.38 < WW ≤ 0.45 < BS`), hoặc parse "(Field-Tested)" trong `market_name`.

---

## 8. Cloudflare Worker

### Routes
| Route | Method | Mục đích |
|---|---|---|
| `/health` | GET | Kiểm tra sống |
| `/cron` | — | Poll deals + diff + match + gửi Telegram |
| `/telegram` | POST | Webhook Telegram Bot |
| `/ingest` | POST | (fallback) nhận snapshot từ extension |
| `/api/auth/qr/start` | POST | Tạo mã QR login (`t.me/<bot>?start=login_<token>`, TTL 3 phút) |
| `/api/auth/qr/status` | POST | Poll trạng thái QR → session token (mỗi mã dùng 1 lần) |
| `/api/auth/telegram` | POST | (legacy) Xác thực Telegram Login Widget |
| `/api/me` | GET/PATCH | Thông tin + cài đặt currency |
| `/api/filters` | GET/POST | List / tạo filter |
| `/api/filters/:id` | PATCH/DELETE | Sửa / xoá / bật-tắt |
| `/api/deals` | GET | Deals hiện tại / lịch sử |

### `wrangler.toml`
```toml
name = "csep-price"
main = "src/index.ts"
compatibility_date = "2024-11-01"

[[d1_databases]]
binding = "DB"
database_name = "csep-price"
database_id = "<điền sau khi tạo>"

[triggers]
crons = ["*/3 * * * *"]   # poll mỗi ~3 phút

[vars]
CSE_API_BASE = "https://csgoempire.com/api/v2"
CSE_DEVICE_UUID = "<uuid cố định>"
DASHBOARD_URL = "https://<app>.vercel.app"
```

### Secrets
| Key | Giá trị |
|---|---|
| `TELEGRAM_BOT_TOKEN` | token từ @BotFather |

### Bot Telegram (mở công khai)
- Lệnh: `/start` (đăng ký), `/new` (tạo filter từng bước), `/filters`, `/deals`, `/settings` (currency, bật/tắt), `/link` (link dashboard), `/help`.
- Không allowlist. Chống lạm dụng: giới hạn số filter/user (vd 10), rate-limit lệnh, lệnh admin cấm user nếu cần.
- Deploy lần đầu: `POST https://api.telegram.org/bot<TOKEN>/setWebhook { url: "https://<worker>/telegram" }`.

### Tin nhắn
```
🟢 Deal mới — AK-47 | Redline (Field-Tested)
💰 Giá: 12.34 coin (≈ $12.34)
📊 Recommended: 15.00 coin (≈ $15.00)
📉 Giảm: 17.7%
🔗 [Mở trên CSGOEmpire]
```
- Inline button `🔗 Mở` → `https://csgoempire.com/withdraw/steam/market?search=<market_name>`.
- Gửi tuần tự, delay ~50ms né rate-limit.

---

## 9. Vercel — Dashboard

- Next.js (App Router) + TypeScript. Đăng nhập bằng **mã QR Telegram** (không dùng Login Widget, không cần `/setdomain`).
  1. `POST /api/auth/qr/start` → token 128-bit ngẫu nhiên, lưu D1 `login_requests` (TTL 3 phút).
  2. QR chứa `https://t.me/<bot>?start=login_<token>`. Quét → bot webhook nhận `/start login_<token>` → đánh dấu `confirmed`.
  3. Dashboard poll `POST /api/auth/qr/status` mỗi 2s → nhận session token HMAC (7 ngày); token QR bị `consumed` (dùng 1 lần).
- Trang: `/` (filter + deals), `/filters/new` (builder đầy đủ), `/deals` (lịch sử), `/settings` (currency).
- Không query D1 trực tiếp; mọi thứ qua Worker `/api/*`.

---

## 10. Chrome Extension (PHỤ TRỢ, tuỳ chọn)

Vì Worker đã poll trực tiếp được, extension **không bắt buộc**. Chỉ dùng khi:
- Endpoint bị chặn lại / rate-limit → extension (chạy trên IP/cookie người dùng) làm nguồn fallback qua `POST /ingest`.
- Cần capture URL item chính xác hoặc dữ liệu bổ sung.

Thiết kế (nếu làm): MV3, `host_permissions: ["https://csgoempire.com/*"]`, `chrome.alarms` mỗi 4 phút, fetch `trading/items` với `credentials:'include'`, đẩy lên `/ingest` kèm `X-Ingest-Token` (pairing qua `/start`).

---

## 11. Kế hoạch triển khai

- **Phase 0 — Verify (xong phần lớn)**: đã xác minh endpoint + headers + filter params + item model.
- **Phase 1 — Lõi**: D1 + bảng, Worker `/cron` poll `price_max_above`, diff item mới, baseline, gửi Telegram cho 1 user (coin).
- **Phase 2 — Bot đa user**: `/start`, tạo filter qua hội thoại, `matchItem` local, chống lạm dụng.
- **Phase 3 — Tiền tệ**: `fx_rates` + cron refresh + `/settings` chọn coin/USD/EUR/GBP.
- **Phase 4 — Dashboard Vercel**: login + builder filter + lịch sử deals.
- **Phase 5 — (tuỳ chọn) Extension fallback + hoàn thiện**: prune `seen_items`, retry/backoff, monitoring.

---

## 12. Rủi ro & giảm thiểu

| Rủi ro | Mức | Giảm thiểu |
|---|---|---|
| Endpoint bị chặn/thay đổi sau này | Thấp–Trung | Header đúng + extension fallback; giám sát lỗi và cảnh báo admin. |
| Poll 10.000 item quá nặng | Thấp | Chỉ fetch `price_max_above` (deals); cap số trang; per_page lớn. |
| Rate-limit từ CSGOEmpire | Trung bình | 3–5 phút/lần, 1 luồng poll, backoff khi 429/403. |
| Telegram rate-limit | Thấp | Gửi tuần tự + delay, giới hạn filter/user. |
| Bùng nổ tin nhắn lần đầu | Cao nếu không xử lý | Baseline lần đầu: ghi `seen_items`, không gửi. |
| Tỷ giá coin thay đổi theo trang | Thấp | Dùng chính endpoint `metadata/exchange-rates` của trang, refresh 1/ngày. |
| ToS CSGOEmpire | Cần lưu ý | Theo dõi cá nhân, tần suất thấp, dùng API nội bộ của chính trang. |

---

## 13. Đã chốt

1. **Tỷ giá**: dùng `metadata/exchange-rates` của chính CSGOEmpire (hiện tại 1 coin ≈ $0.614), refresh 1/ngày.
2. **Ngưỡng giảm giá**: gợi ý sẵn **0% / 6% / 12%** + cho nhập tùy chỉnh.
3. **URL item**: link search `/withdraw/steam/market?search=<market_name>`.

> Bước tiếp theo: scaffold **Phase 1** (Worker + D1 + poll `price_max_above` + diff item mới + gửi Telegram cho 1 user).
