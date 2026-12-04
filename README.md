# csgoemprice

Theo dõi giá trên CSGOEmpire (`/withdraw/steam/market`) và gửi cảnh báo Telegram khi có item **mới** có giá **thấp hơn Recommended price** (hoặc khớp filter).

Stack: Cloudflare Workers + D1 + Telegram Bot. Kiến trúc chi tiết xem [`ARCHITECTURE.md`](./ARCHITECTURE.md).

## Cấu trúc repo

```
backend/    Cloudflare Worker (API + cron + render card + Telegram)  → deploy Cloudflare
frontend/   Next.js dashboard (login username Telegram + quản lý filter)         → deploy Vercel
```

## Yêu cầu

- Node.js 18+ và tài khoản Cloudflare.
- **Telegram bot token** (tạo ở @BotFather).
- (Tuỳ chọn, khuyến nghị) **CSGOEmpire API key** — tạo tại https://csgoempire.com/trading/apikey (cần bật 2FA). Có key thì `per_page` tăng từ 200 → 2500, bớt request và ổn định hơn.

## Cài đặt backend (Cloudflare Worker)

```bash
cd backend
npm install
```

1. **Tạo database D1** rồi điền `database_id` vào `wrangler.toml`:
   ```bash
   npx wrangler d1 create csgoemprice
   ```

2. **Điền `CSE_DEVICE_UUID`** trong `wrangler.toml` (sinh bằng `uuidgen` hoặc `npx wrangler secret put` nếu muốn giữ kín).

3. **Điền token & API key** vào `[vars]` trong `wrangler.toml`:
   ```toml
   TELEGRAM_BOT_TOKEN = "123456:ABC..."   # token bot từ @BotFather
   CSE_API_KEY = ""                        # tuỳ chọn (API key CSGOEmpire)
   ```

4. **Khởi tạo bảng D1**:
   ```bash
   npm run db:init:remote
   ```

5. **Deploy**:
   ```bash
   npm run deploy
   ```

6. **Trỏ webhook Telegram** về Worker (thay `<TOKEN>` và `<WORKER_URL>`):
   ```bash
   curl "https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://<WORKER_URL>/telegram"
   ```

## Dùng thử

- Mở bot, gõ `/start` — đăng ký để bot gửi được thông báo cho bạn.
- **Bot chỉ gửi thông báo.** Mọi cài đặt (tạo filter, chọn tiền tệ, xem deal) đều ở **dashboard web** (đăng nhập bằng username Telegram).
- Tin thông báo kèm nút mở item: `https://csgoempire.com/item/<id>`.

## Dashboard web (Vercel)

Dashboard nằm trong thư mục `frontend/` (Next.js), đăng nhập bằng **username Telegram** (cùng `telegram_user_id` với bot):

1. Mở bot, nhấn `/start` một lần để bot lưu username + chat_id.
2. Mở dashboard → nhập username Telegram → bấm **Đăng nhập**.
3. Nếu chưa từng `/start`, dashboard chuyển sang trang `/connect` với nút mở Telegram (deep-link `?start=connect`) và nút **Kiểm tra lại** sau khi bạn nhấn Start.

Không cần quét QR, không cần nhập số điện thoại, không cần `/setdomain` trong BotFather.

```bash
cd frontend
cp .env.example .env.local
# Điền NEXT_PUBLIC_WORKER_URL (URL worker đã deploy) và NEXT_PUBLIC_TELEGRAM_BOT_USERNAME
npm install
npm run dev      # chạy local, hoặc:
npm run build && npm start
```

Deploy lên Vercel: import repo → root directory = `frontend`, rồi set 2 env `NEXT_PUBLIC_WORKER_URL` và `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME`.

### API REST của Worker (cho dashboard)

| Route | Mô tả |
|---|---|
| `POST /api/auth/challenge` | Tạo deep-link login một lần theo username |
| `GET /api/auth/challenge/:nonce` | Poll challenge; chỉ trả session sau khi đúng Telegram user nhấn Start |
| `GET/PATCH /api/me` | Thông tin + cập nhật currency |
| `GET/POST /api/filters` | List / tạo filter |
| `PATCH/DELETE /api/filters/:id` | Sửa / xoá filter |
| `GET /api/deals` | Lịch sử deal (quy đổi theo tiền tệ đã dùng lúc gửi) |
| `POST /api/unlink` | Ngắt kết nối bot: dừng thông báo, cần `/start` lại để đăng nhập |

Tất cả (trừ `/api/auth/*`) cần header `Authorization: Bearer <token>`.

## Lưu ý

- **Bắt buộc `/start` một lần**: Telegram không cho bot nhắn tin cho người chưa mở bot, nên nhập username chỉ đăng nhập được khi tài khoản đã `/start`. Nếu bot bị chặn, dashboard hiện cảnh báo; mở bot nhấn Start để bật lại.
- **Tiền tệ chỉ áp dụng cho thông báo về sau.** Caption và ảnh card dùng cùng một tiền tệ tại thời điểm gửi; thông báo cũ giữ nguyên đơn vị lúc gửi.
- **Ngắt kết nối bot** (tab Cài đặt) bỏ chat_id, dừng thông báo và xoá trạng thái "đã thấy". Filter và tiền tệ được giữ lại; `/start` lại để kết nối tiếp.
- **Lần chạy cron đầu tiên là "baseline"** (ghi nhận các item hiện có, không gửi thông báo) để tránh bùng nổ tin nhắn. Từ lần sau mới báo item **mới**.
- Tần suất poll mặc định mỗi **3 phút** (sửa `crons` trong `wrangler.toml`).
- Tỷ giá coin→USD/EUR/GBP lấy từ chính CSGOEmpire (`/api/v2/metadata/exchange-rates`), refresh mỗi 24h.
