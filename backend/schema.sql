CREATE TABLE IF NOT EXISTS users (
  telegram_user_id INTEGER PRIMARY KEY,
  username         TEXT,
  chat_id          INTEGER NOT NULL,
  currency         TEXT DEFAULT 'coin',   -- coin | usd | eur | gbp
  is_active        INTEGER DEFAULT 1,
  is_admin         INTEGER DEFAULT 0,
  delivery_error   TEXT,                  -- lỗi gửi Telegram gần nhất (NULL = OK)
  delivery_checked_at INTEGER,            -- epoch ms
  created_at       TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS filters (
  id         TEXT PRIMARY KEY,            -- uuid v4
  user_id    INTEGER NOT NULL,
  name       TEXT,
  conditions TEXT NOT NULL,               -- JSON FilterConditions
  is_active  INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS notifications (
  id                     INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id                INTEGER NOT NULL,
  filter_id              TEXT,
  item_id                INTEGER,
  market_name            TEXT,
  market_value           REAL,
  suggested_price        REAL,
  above_recommended_price REAL,
  currency               TEXT,
  payload                TEXT,
  message_id             INTEGER,          -- id tin Telegram (để xoá tin khi xoá thông báo)
  created_at             TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS auth_challenges (
  nonce       TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  verified_at INTEGER,
  consumed_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_auth_challenges_expiry ON auth_challenges(expires_at);

-- Item đã thấy/gửi theo TỪNG user + giá tại lần thông báo gần nhất.
-- Giá khác đi (và item vẫn khớp filter) => gửi thông báo lại.
-- price = NULL: đã thấy nhưng chưa từng gửi (dữ liệu cũ) — lần cron sau ghi giá hiện tại.
CREATE TABLE IF NOT EXISTS sent_items (
  user_id    INTEGER NOT NULL,
  item_id    INTEGER NOT NULL,
  price      REAL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_filters_active ON filters(is_active, user_id);
CREATE INDEX IF NOT EXISTS idx_notifications_u ON notifications(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_notifications_dedup ON notifications(user_id, item_id, market_value);
CREATE INDEX IF NOT EXISTS idx_sent_item ON sent_items(item_id);
