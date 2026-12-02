CREATE TABLE IF NOT EXISTS members (
  name TEXT PRIMARY KEY,
  pin_hash TEXT NOT NULL,
  house TEXT NOT NULL DEFAULT 'gryffindor',
  room_id TEXT NOT NULL DEFAULT '404',
  xp INTEGER NOT NULL DEFAULT 0,
  room_img TEXT NOT NULL DEFAULT '',
  room_note TEXT NOT NULL DEFAULT '',
  state_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS club_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  settings_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
