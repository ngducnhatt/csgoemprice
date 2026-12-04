import type { Currency, Env } from './types';
import { initSchema, upsertUser, verifyLoginChallenge } from './store';
import { renderDealCard } from './card';
import { fmt, resolveCurrency } from './currency';

const TG = 'https://api.telegram.org';
const STEAM_CDN = 'https://community.cloudflare.steamstatic.com/economy/image/';

/** Bỏ hậu tố kích thước có sẵn (vd "/62fx62f") khỏi đường dẫn icon Steam CDN. */
function stripSizeSuffix(path: string): string {
  return path.replace(/\/\d+(?:fx\d+)?(?:[fp])?$/, '');
}

/**
 * URL ảnh item từ icon_url của CSGOEmpire (đường dẫn Steam CDN).
 * Mặc định lấy bản thumbnail 256px giống card trên site (được phóng lên khi render).
 */
export function itemImageUrl(iconUrl: string | null | undefined, thumb = true): string | undefined {
  if (!iconUrl) return undefined;
  if (!iconUrl.startsWith('http')) {
    const base = stripSizeSuffix(iconUrl);
    return STEAM_CDN + base + (thumb ? '/256f' : '');
  }
  // URL tuyệt đối: bỏ hậu tố kích thước cũ rồi gắn thumbnail.
  if (thumb) return stripSizeSuffix(iconUrl) + '/256f';
  return iconUrl;
}

export interface TgResult {
  ok: boolean;
  status: number;
  description?: string;
  /** message_id của tin vừa gửi (sendMessage/sendPhoto). */
  messageId?: number;
}

async function parseTgResponse(res: Response): Promise<TgResult> {
  let data: { ok?: boolean; description?: string; result?: { message_id?: number } } | null = null;
  try {
    data = await res.json();
  } catch {
    // response không phải JSON
  }
  return {
    ok: res.ok && data?.ok !== false,
    status: res.status,
    description: data?.description,
    messageId: typeof data?.result?.message_id === 'number' ? data.result.message_id : undefined,
  };
}

function networkError(e: unknown): TgResult {
  return { ok: false, status: 0, description: e instanceof Error ? e.message : 'network error' };
}

async function api(env: Env, method: string, body: Record<string, unknown>): Promise<TgResult> {
  try {
    const res = await fetch(`${TG}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return parseTgResponse(res);
  } catch (e) {
    return networkError(e);
  }
}

/** API Telegram với multipart FormData (gửi ảnh PNG). */
async function apiForm(env: Env, method: string, form: FormData): Promise<TgResult> {
  try {
    const res = await fetch(`${TG}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: 'POST',
      body: form,
    });
    return parseTgResponse(res);
  } catch (e) {
    return networkError(e);
  }
}

/** Lỗi không thể tự khỏi khi retry: user chặn bot / chưa start / tài khoản bị khoá. */
function isDeliveryBlocked(r: TgResult): boolean {
  const d = (r.description ?? '').toLowerCase();
  return (
    r.status === 403 ||
    d.includes('bot was blocked') ||
    d.includes('user is deactivated') ||
    d.includes('chat not found')
  );
}

/** Thông báo lỗi gửi dễ hiểu để hiện trên dashboard. */
export function describeDeliveryError(r: TgResult): string {
  const d = (r.description ?? '').toLowerCase();
  if (d.includes('blocked')) return 'Bạn đã chặn bot. Mở bot Telegram và nhấn Start để bật lại thông báo.';
  if (d.includes('chat not found')) return 'Bot chưa có cuộc trò chuyện với tài khoản này. Mở bot và nhấn /start.';
  if (d.includes('deactivated')) return 'Tài khoản Telegram đã bị vô hiệu hoá.';
  if (r.status === 0) return 'Không kết nối được tới Telegram (lỗi tạm thời, sẽ tự thử lại).';
  return r.description ?? `Telegram trả lỗi ${r.status}.`;
}

export async function sendMessage(env: Env, chatId: number, text: string): Promise<boolean> {
  return (await api(env, 'sendMessage', { chat_id: chatId, text })).ok;
}

/** Gửi thông báo deal: ảnh card + caption, kèm link item chi tiết: https://csgoempire.com/item/{id} */
export interface SendDealResult {
  ok: boolean;
  /** message_id của tin Telegram (lưu để tham chiếu). */
  messageId: number | null;
  error?: string;
  /** true = user chặn bot / chưa start / tài khoản bị khoá (retry vô ích ngay). */
  blocked?: boolean;
}

export async function sendDeal(
  env: Env,
  chatId: number,
  opts: {
    itemId: number;
    marketName: string;
    /** Tiền tệ user chọn lúc gửi. Caption và ảnh card dùng chung tiền tệ này. */
    currency: Currency;
    /** Tỷ giá (cùng nguồn với cron) để đổi coin -> tiền tệ. */
    rates?: Record<string, number>;
    discount: string;
    filterLabel: string;
    iconUrl?: string;
    /** Số liệu thô (coin) — mọi giá hiển thị đều tính từ đây. */
    marketValue: number;
    suggestedPrice: number;
    aboveRecommended: number;
    wear?: number | null;
  },
): Promise<SendDealResult> {
  const cur = resolveCurrency(opts.currency, opts.rates);
  const text = [
    `${opts.marketName}`,
    `💰 Giá: ${fmt(opts.marketValue, cur, opts.rates)}`,
    `📊 Giá đề xuất: ${fmt(opts.suggestedPrice, cur, opts.rates)}`,
    `📉 Giảm: ${opts.discount}`,
    `🔎 Filter: ${opts.filterLabel}`,
  ].join('\n');
  const replyMarkup = {
    inline_keyboard: [
      [{ text: '🔗 Mở trên CSGOEmpire', url: `https://csgoempire.com/item/${opts.itemId}` }],
    ],
  };

  // 1) Card ảnh giống hệt card trên CSGOEmpire (render server-side bằng resvg).
  if (opts.iconUrl) {
    try {
      const res = await fetch(opts.iconUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
      });
      if (res.ok) {
        const icon = new Uint8Array(await res.arrayBuffer());
        const rt0 = performance.now();
        const png = await renderDealCard({
          marketName: opts.marketName,
          marketValue: opts.marketValue,
          suggestedPrice: opts.suggestedPrice,
          aboveRecommended: opts.aboveRecommended,
          wear: opts.wear,
          iconImage: icon,
          currency: cur,
          rates: opts.rates,
        });
        console.log(`sendDeal: renderDealCard took ${(performance.now() - rt0).toFixed(1)}ms (icon ${icon.length}B)`);
        const form = new FormData();
        form.append('chat_id', String(chatId));
        form.append('caption', text);
        form.append('reply_markup', JSON.stringify(replyMarkup));
        form.append('photo', new Blob([png as unknown as ArrayBuffer], { type: 'image/png' }), 'deal.png');
        const r = await apiForm(env, 'sendPhoto', form);
        console.log(`sendDeal: card sendPhoto ok=${r.ok}`);
        if (r.ok) return { ok: true, messageId: r.messageId ?? null };
        if (isDeliveryBlocked(r)) return { ok: false, messageId: null, error: describeDeliveryError(r), blocked: true };
      }
    } catch (e) {
      console.log(`sendDeal: card render/send failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      // fallback bên dưới
    }
  }

  // 2) Fallback: gửi ảnh item theo URL; nếu vẫn lỗi thì gửi text.
  if (opts.iconUrl) {
    const r = await api(env, 'sendPhoto', {
      chat_id: chatId,
      photo: opts.iconUrl,
      caption: text,
      reply_markup: replyMarkup,
    });
    if (r.ok) {
      console.log('sendDeal: fallback photo-by-url ok');
      return { ok: true, messageId: r.messageId ?? null };
    }
    if (isDeliveryBlocked(r)) return { ok: false, messageId: null, error: describeDeliveryError(r), blocked: true };
  }
  console.log('sendDeal: fallback text');
  const r = await api(env, 'sendMessage', {
    chat_id: chatId,
    text,
    reply_markup: replyMarkup,
  });
  if (r.ok) return { ok: true, messageId: r.messageId ?? null };
  return {
    ok: false,
    messageId: null,
    error: describeDeliveryError(r),
    blocked: isDeliveryBlocked(r),
  };
}

// ---------- webhook ----------
interface TgChat {
  id: number;
  type?: 'private' | 'group' | 'supergroup' | 'channel';
  username?: string;
}
interface TgFrom {
  id: number;
  username?: string;
}
interface TgMessage {
  message_id: number;
  chat: TgChat;
  from?: TgFrom;
  text?: string;
}
interface TgUpdate {
  message?: TgMessage;
}

export async function handleTelegramWebhook(env: Env, body: TgUpdate): Promise<void> {
  await initSchema(env);
  const msg = body.message;
  if (!msg) return;

  // Chỉ xử lý chat riêng tư.
  if (msg.chat.type && msg.chat.type !== 'private') return;

  const chatId = msg.chat.id;
  const uid = msg.from?.id ?? chatId;
  const username = msg.from?.username;
  const text = (msg.text ?? '').trim();
  if (!text.startsWith('/')) return;

  const [rawCmd, startPayload] = text.split(/\s+/);
  const cmd = rawCmd.split('@')[0];
  switch (cmd) {
    case '/start': {
      await upsertUser(env, { telegram_user_id: uid, username, chat_id: chatId });
      let loginConfirmed = false;
      if (startPayload?.startsWith('login_')) {
        const nonce = startPayload.slice('login_'.length);
        if (/^[0-9a-f-]{36}$/i.test(nonce)) {
          loginConfirmed = await verifyLoginChallenge(env, nonce, uid);
        }
      }

      await sendMessage(
        env,
        chatId,
        loginConfirmed
          ? '✅ Đã xác nhận đăng nhập dashboard. Bạn có thể quay lại trình duyệt.'
          : '👋 Đã kết nối! Giờ bạn có thể tạo filter và nhận thông báo deal.' +
              (env.DASHBOARD_URL ? `\n\n🌐 ${env.DASHBOARD_URL}` : ''),
      );
      return;
    }
    case '/help':
      await sendMessage(
        env,
        chatId,
        'Bot gửi thông báo khi có item rẻ hơn Recommended.\n\nĐăng nhập dashboard bằng username Telegram để tạo filter và chọn tiền tệ.' +
          (env.DASHBOARD_URL ? `\n\n${env.DASHBOARD_URL}` : ''),
      );
      return;
    case '/link':
      await sendMessage(
        env,
        chatId,
        env.DASHBOARD_URL ? `Dashboard: ${env.DASHBOARD_URL}` : 'Chưa cấu hình DASHBOARD_URL.',
      );
      return;
    default:
      await sendMessage(env, chatId, 'Bot chỉ gửi thông báo. Cấu hình tại dashboard web.');
  }
}
