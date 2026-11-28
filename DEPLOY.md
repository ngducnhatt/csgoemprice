# Hướng dẫn triển khai (Deploy)

Hệ thống gồm 2 phần cần deploy:
1. **Cloudflare Worker + D1** — bộ não (poll giá + bot Telegram + REST API).
2. **Vercel (Next.js)** — dashboard web.

---

## 0. Chuẩn bị

Cần có sẵn:

| Thứ | Lấy ở đâu |
|---|---|
| Telegram bot token | @BotFather → `/newbot` → lấy token |
| Telegram bot username | @BotFather (vd `mydeals_bot`, **không** có `@`) |
| (Tuỳ chọn) CSGOEmpire API key | https://csgoempire.com/trading/apikey (cần bật 2FA) |

---

## 1. Deploy Cloudflare Worker + D1

Mở terminal trong thư mục `backend/` (chứa worker).

### 1.1 Cài dependency & đăng nhập

```bash
cd backend
npm install
npx wrangler login          # mở trình duyệt, đăng nhập Cloudflare
```

### 1.2 Tạo database D1

```bash
npx wrangler d1 create csep-price
```

Kết quả in ra dạng:
```
database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

Copy `database_id` đó, mở `wrangler.toml`, thay dòng:
```toml
database_id = "REPLACE_WITH_YOUR_D1_ID"
```

### 1.3 Điền `CSE_DEVICE_UUID`

Sinh UUID (macOS/Linux):
```bash
uuidgen
```

Copy kết quả, thay trong `wrangler.toml`:
```toml
CSE_DEVICE_UUID = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

### 1.4 Điền token & API key

Mở `wrangler.toml`, trong mục `[vars]` điền:

```toml
TELEGRAM_BOT_TOKEN = "123456:ABC..."   # token bot từ @BotFather
# TELEGRAM_BOT_USERNAME = "mydeals_bot" # tuỳ chọn; bỏ trống worker tự lấy qua getMe
CSE_API_KEY = ""                        # tuỳ chọn: API key CSGOEmpire
```

> Không cần `wrangler secret put`. `CSE_API_KEY` để trống vẫn chạy (chế độ guest, `per_page` tối đa 200). Có key thì 2500 — bớt request hơn.
>
> ⚠️ Vì token/khóa nằm ở file `wrangler.toml`, đừng đẩy repo chứa giá trị thật lên GitHub public (nếu cần, thêm `wrangler.toml` vào `.gitignore`).

### 1.5 Khởi tạo bảng D1

```bash
npx wrangler d1 execute csep-price --file=schema.sql --remote
```

### 1.6 Deploy

```bash
npx wrangler deploy
```

Ghi lại **URL Worker** in ra ở cuối (dạng `https://csep-price.<subdomain>.workers.dev`). Nếu chưa thấy URL, vào Cloudflare dashboard → **Workers & Pages** → chọn worker → lấy URL ở mục "Preview" hoặc "Custom Domains". Lần đầu có thể cần bật subdomain `*.workers.dev`.

### 1.7 Trỏ webhook Telegram về Worker

```bash
curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<WORKER_URL>/telegram"
```

Kiểm tra webhook đã set:
```bash
curl "https://api.telegram.org/bot<TOKEN>/getWebhookInfo"
```
Cần thấy `"url": "https://<WORKER_URL>/telegram"` và không có `last_error_message`.

### 1.8 Test nhanh

```bash
curl https://<WORKER_URL>/health        # trả về {"ok":true}
```

Mở Telegram, nhắn `/start` cho bot. Sau đó mở dashboard web, quét mã QR để đăng nhập và tạo filter.

> **Lưu ý baseline:** lần chạy cron đầu tiên (sau 1 chu kỳ cron, mặc định 3 phút) sẽ chỉ ghi nhận item hiện có, **chưa gửi thông báo**. Từ chu kỳ sau mới báo item **mới** xuất hiện khớp filter.

---

## 2. Deploy Vercel Dashboard

Dashboard nằm trong `frontend/`.

### 2.1 Không cần `/setdomain`

Dashboard dùng **QR login qua bot deep-link** (`https://t.me/<bot>?start=login_<token>`), không dùng Telegram Login Widget nên **không cần** `/setdomain` trong BotFather.

Worker tự lấy username bot qua `getMe` và cache vào D1. Nếu muốn cố định, thêm vào `wrangler.toml`:
```toml
TELEGRAM_BOT_USERNAME = "mydeals_bot"   # không có @
```

> Điều kiện bắt buộc: webhook Telegram đã trỏ về Worker (bước 1.7), vì bot phải nhận được `/start login_<token>` khi người dùng quét mã.

### 2.2 Cấu hình env

```bash
cd frontend
cp .env.example .env.local
```

Điền:
```
NEXT_PUBLIC_WORKER_URL=https://<WORKER_URL>          # URL ở bước 1.6
NEXT_PUBLIC_TELEGRAM_BOT_USERNAME=mydeals_bot        # username bot, không có @
```

### 2.3 Deploy lên Vercel

**Cách A — dùng Vercel CLI:**
```bash
cd frontend
npm install
npx vercel          # lần đầu đăng nhập, làm theo prompt
npx vercel --prod
```

**Cách B — import từ GitHub (khuyến nghị):**
1. Đẩy repo lên GitHub.
2. Vercel → **Add New Project** → import repo.
3. Cấu hình:
   - **Root Directory**: `frontend`
   - **Build Command**: `npm run build` (mặc định)
   - **Output Directory**: `.next` (mặc định)
4. Environment Variables (Project Settings → Environment Variables):
   - `NEXT_PUBLIC_WORKER_URL` = URL worker
   - `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` = username bot
5. Deploy.

> `NEXT_PUBLIC_*` được **đọc lúc build**, nên phải set env **trước khi** build/deploy (sau khi đổi env cần redeploy).

### 2.4 Test

Mở URL Vercel → quét mã QR bằng camera điện thoại → Telegram mở bot → nhấn **Start** → dashboard tự đăng nhập. Mã QR sống 3 phút và chỉ dùng được 1 lần; hết hạn thì bấm “Tạo mã mới”. Filter tạo trên web dùng chung với bot (cùng `telegram_user_id`).

---

## 3. Troubleshooting

| Vấn đề | Nguyên nhân / cách xử lý |
|---|---|
| Webhook không nhận lệnh | Chạy `getWebhookInfo`; kiểm tra URL đúng và bot token đúng. |
| Quét QR nhưng dashboard không tự đăng nhập | Bot chưa nhận được `/start login_<token>`: kiểm tra webhook (bước 1.7), thử nhắn `/start` cho bot. Mã hết hạn sau 3 phút → bấm “Tạo mã mới”. |
| QR báo “không hợp lệ hoặc đã hết hạn” | Mã đã dùng hoặc quá 3 phút. Tạo mã mới trên dashboard rồi quét lại. |
| Trình quét không mở được bot | Dùng camera điện thoại (không dùng mục Telegram → Settings → Devices → Add Device — mục đó chỉ nhận QR đăng nhập Telegram Web). |
| Log cron: `fetchDeals failed ... rate_limited` | CSGOEmpire chặn/tốc độ khi fetch nhiều trang từ IP Cloudflare. **Thêm `CSE_API_KEY`** (per_page 200 → 2500, còn ~2 request/chu kỳ) — đây là nguyên nhân phổ biến nhất khi dùng filter giảm giá 0%. |
| Worker trả `csgoempire_blocked_403` | IP datacenter bị CSGOEmpire chặn. Thêm `CSE_API_KEY`; nếu vẫn chặn thì phải đổi vùng/route hoặc dùng extension làm nguồn (chưa triển khai). |
| Cron không chạy | Kiểm tra `[triggers] crons` trong `wrangler.toml`; xem log ở Cloudflare dashboard → worker → Logs. |
| Không có thông báo | Nhớ **baseline lần đầu** (chu kỳ đầu sau khi có filter chỉ ghi nhận, chưa gửi). Kiểm tra user đã `/start` (có `chat_id`) và filter đang bật. |
| Dashboard báo lỗi 401 | Phiên hết hạn → đăng xuất, đăng nhập lại. |
