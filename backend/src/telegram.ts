import type { Env } from './types';
import { sha256Hex } from './auth';
import { confirmLoginRequest, getMeta, initSchema, setMeta, upsertUser } from './store';
import { renderDealCard } from './card';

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

async function api(env: Env, method: string, body: Record<string, unknown>): Promise<boolean> {
  try {
    const res = await fetch(`${TG}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** API Telegram với multipart FormData (gửi ảnh PNG). */
async function apiForm(env: Env, method: string, form: FormData): Promise<boolean> {
  try {
    const res = await fetch(`${TG}/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
      method: 'POST',
      body: form,
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Username bot (không có @) để tạo link t.me cho QR login. Cache trong bảng meta. */
export async function getBotUsername(env: Env): Promise<string | null> {
  if (env.TELEGRAM_BOT_USERNAME) return env.TELEGRAM_BOT_USERNAME;
  const cached = await getMeta(env, 'bot_username');
  if (cached) return cached;
  try {
    const res = await fetch(`${TG}/bot${env.TELEGRAM_BOT_TOKEN}/getMe`);
    if (!res.ok) return null;
    const data = (await res.json()) as { ok?: boolean; result?: { username?: string } };
    const username = data.result?.username ?? null;
    if (username) await setMeta(env, 'bot_username', username);
    return username;
  } catch {
    return null;
  }
}

export async function sendMessage(env: Env, chatId: number, text: string): Promise<boolean> {
  return api(env, 'sendMessage', { chat_id: chatId, text });
}

/** Gửi thông báo deal: ảnh card + caption, kèm link item chi tiết: https://csgoempire.com/item/{id} */
export async function sendDeal(
  env: Env,
  chatId: number,
  opts: {
    itemId: number;
    marketName: string;
    price: string;
    recommended: string;
    discount: string;
    filterLabel: string;
    iconUrl?: string;
    /** Số liệu thô (coin) để render card ảnh giống card trên CSGOEmpire. */
    marketValue?: number;
    suggestedPrice?: number;
    aboveRecommended?: number;
    wear?: number | null;
  },
): Promise<boolean> {
  const text = [
    `${opts.marketName}`,
    `💰 Giá: ${opts.price}`,
    `📊 Giá đề xuất: ${opts.recommended}`,
    `📉 Giảm: ${opts.discount}`,
    `🔎 Filter: ${opts.filterLabel}`,
  ].join('\n');
  const replyMarkup = {
    inline_keyboard: [
      [{ text: '🔗 Mở trên CSGOEmpire', url: `https://csgoempire.com/item/${opts.itemId}` }],
    ],
  };

  // 1) Card ảnh giống hệt card trên CSGOEmpire (render server-side bằng resvg).
  if (
    opts.iconUrl &&
    typeof opts.marketValue === 'number' &&
    typeof opts.suggestedPrice === 'number' &&
    typeof opts.aboveRecommended === 'number'
  ) {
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
        });
        console.log(`sendDeal: renderDealCard took ${(performance.now() - rt0).toFixed(1)}ms (icon ${icon.length}B)`);
        const form = new FormData();
        form.append('chat_id', String(chatId));
        form.append('caption', text);
        form.append('reply_markup', JSON.stringify(replyMarkup));
        form.append('photo', new Blob([png as unknown as ArrayBuffer], { type: 'image/png' }), 'deal.png');
        const ok = await apiForm(env, 'sendPhoto', form);
        console.log(`sendDeal: card sendPhoto ok=${ok}`);
        if (ok) return true;
      }
    } catch (e) {
      console.log(`sendDeal: card render/send failed: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
      // fallback bên dưới
    }
  }

  // 2) Fallback: gửi ảnh item theo URL; nếu vẫn lỗi thì gửi text.
  if (opts.iconUrl) {
    const photoOk = await api(env, 'sendPhoto', {
      chat_id: chatId,
      photo: opts.iconUrl,
      caption: text,
      reply_markup: replyMarkup,
    });
    if (photoOk) {
      console.log('sendDeal: fallback photo-by-url ok');
      return true;
    }
  }
  console.log('sendDeal: fallback text');
  return api(env, 'sendMessage', {
    chat_id: chatId,
    text,
    reply_markup: replyMarkup,
  });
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

  // Chỉ xử lý chat riêng tư (không cho phép xác nhận QR từ group/kênh).
  if (msg.chat.type && msg.chat.type !== 'private') return;

  const chatId = msg.chat.id;
  const uid = msg.from?.id ?? chatId;
  const username = msg.from?.username;
  const text = (msg.text ?? '').trim();
  if (!text.startsWith('/')) return;

  const [rawCmd, ...args] = text.split(/\s+/);
  const cmd = rawCmd.split('@')[0];
  switch (cmd) {
    case '/start': {
      await upsertUser(env, { telegram_user_id: uid, username, chat_id: chatId });

      // QR login: link quét mã dạng https://t.me/<bot>?start=login_<token>
      const payload = args[0] ?? '';
      if (payload.startsWith('login_')) {
        const tokenHash = await sha256Hex(payload.slice('login_'.length));
        const ok = await confirmLoginRequest(env, tokenHash, {
          telegram_user_id: uid,
          username,
          chat_id: chatId,
        });
        await sendMessage(
          env,
          chatId,
          ok
            ? `✅ Đăng nhập thành công${username ? ` với @${username}` : ''}!\nQuay lại trình duyệt — trang sẽ tự chuyển vào dashboard.`
            : '⚠️ Mã QR không hợp lệ hoặc đã hết hạn.\nMở lại trang đăng nhập và quét mã mới.',
        );
        return;
      }

      await sendMessage(
        env,
        chatId,
        '👋 Bot này chỉ gửi thông báo deal. Để tạo filter, mở dashboard web và đăng nhập bằng mã QR.' +
          (env.DASHBOARD_URL ? `\n\n🌐 ${env.DASHBOARD_URL}` : ''),
      );
      return;
    }
    case '/help':
      await sendMessage(
        env,
        chatId,
        'Bot chỉ gửi thông báo khi có item rẻ hơn Recommended.\n\nCài đặt filter + tiền tệ tại dashboard web (đăng nhập bằng mã QR).' +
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
