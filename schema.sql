-- 跨设备剪贴板：设备表 + 加密片段表（服务端只见密文）
CREATE TABLE IF NOT EXISTS devices (
  id          TEXT PRIMARY KEY,
  email       TEXT NOT NULL,
  name        TEXT,
  ip          TEXT,
  ua          TEXT,
  created_at  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL,
  revoked     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_devices_email ON devices(email);
CREATE INDEX IF NOT EXISTS idx_devices_seen  ON devices(email, last_seen DESC);

CREATE TABLE IF NOT EXISTS clips (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  email       TEXT NOT NULL,
  device_id   TEXT NOT NULL,
  iv          TEXT NOT NULL,
  data        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_clips_email_time ON clips(email, created_at DESC);
