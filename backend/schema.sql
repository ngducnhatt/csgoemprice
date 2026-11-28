CREATE TABLE IF NOT EXISTS users (
  telegram_user_id INTEGER PRIMARY KEY,
  username         TEXT,
  chat_id          INTEGER NOT NULL,
  currency         TEXT DEFAULT 'coin',   -- coin | usd | eur | gbp
  is_active        INTEGER DEFAULT 1,
  is_admin         INTEGER DEFAULT 0,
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
  created_at             TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS meta (
  key   TEXT PRIMARY KEY,
  value TEXT
);

-- QR login: mỗi dòng là 1 mã QR dùng 1 lần (3 phút). Bot xác nhận qua /start login_<token>.
-- Lưu SHA-256 của token (không lưu token gốc).
CREATE TABLE IF NOT EXISTS login_requests (
  token_hash       TEXT PRIMARY KEY,
  status           TEXT NOT NULL DEFAULT 'pending', -- pending | confirmed | consumed
  telegram_user_id INTEGER,
  username         TEXT,
  chat_id          INTEGER,
  expires_at       INTEGER NOT NULL,                -- epoch ms
  created_at       TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_filters_user    ON filters(user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_notifications_u ON notifications(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_login_requests_exp ON login_requests(expires_at);
