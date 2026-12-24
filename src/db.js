import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const SCHEMA = `
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','moderator','admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','deleted')),
  verified INTEGER NOT NULL DEFAULT 0,
  org_name TEXT NOT NULL DEFAULT '',
  trusted INTEGER NOT NULL DEFAULT 0,
  county TEXT NOT NULL,
  community TEXT NOT NULL DEFAULT '',
  notify_emergency INTEGER NOT NULL DEFAULT 1,
  notify_comments INTEGER NOT NULL DEFAULT 1,
  reset_hash TEXT,
  reset_expires INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX users_county ON users(county, status);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE posts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  client_id TEXT,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  county TEXT,                       -- NULL means all Liberia
  community TEXT NOT NULL DEFAULT '',
  on_date TEXT, on_time TEXT,
  contact_phone TEXT,
  image TEXT, image_w INTEGER, image_h INTEGER, image_bytes INTEGER,
  status TEXT NOT NULL CHECK (status IN ('pending','published','hidden','removed','deleted')),
  cleared INTEGER NOT NULL DEFAULT 0, -- a moderator has checked it; reports no longer auto-hide it
  mod_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  published_at INTEGER,
  edited_at INTEGER,
  ended_at INTEGER,
  expires_at INTEGER NOT NULL,
  like_count INTEGER NOT NULL DEFAULT 0,
  comment_count INTEGER NOT NULL DEFAULT 0,
  UNIQUE (user_id, client_id)
);
CREATE INDEX posts_feed ON posts(status, published_at DESC, id DESC);
CREATE INDEX posts_user ON posts(user_id);
CREATE INDEX posts_image ON posts(image);

CREATE VIRTUAL TABLE posts_fts USING fts5(
  title, body, community, content='posts', content_rowid='id',
  tokenize='porter unicode61 remove_diacritics 2'
);
CREATE TRIGGER posts_ai AFTER INSERT ON posts BEGIN
  INSERT INTO posts_fts(rowid, title, body, community) VALUES (new.id, new.title, new.body, new.community);
END;
CREATE TRIGGER posts_au AFTER UPDATE OF title, body, community ON posts BEGIN
  INSERT INTO posts_fts(posts_fts, rowid, title, body, community) VALUES ('delete', old.id, old.title, old.body, old.community);
  INSERT INTO posts_fts(rowid, title, body, community) VALUES (new.id, new.title, new.body, new.community);
END;

CREATE TABLE likes (
  user_id INTEGER NOT NULL REFERENCES users(id),
  post_id INTEGER NOT NULL REFERENCES posts(id),
  PRIMARY KEY (post_id, user_id)
) WITHOUT ROWID;

CREATE TABLE comments (
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES posts(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  client_id TEXT,
  body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden','removed','deleted')),
  cleared INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (user_id, client_id)
);
CREATE INDEX comments_post ON comments(post_id, id);

CREATE TABLE reports (
  id INTEGER PRIMARY KEY,
  reporter_id INTEGER NOT NULL REFERENCES users(id),
  post_id INTEGER REFERENCES posts(id),
  comment_id INTEGER REFERENCES comments(id),
  reason TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  open INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  CHECK ((post_id IS NULL) <> (comment_id IS NULL))
);
CREATE UNIQUE INDEX reports_post ON reports(post_id, reporter_id) WHERE post_id IS NOT NULL;
CREATE UNIQUE INDEX reports_comment ON reports(comment_id, reporter_id) WHERE comment_id IS NOT NULL;

CREATE TABLE follows (
  user_id INTEGER NOT NULL REFERENCES users(id),
  category TEXT NOT NULL,
  PRIMARY KEY (category, user_id)
) WITHOUT ROWID;

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,                -- a category id, or comment / moderation
  text TEXT NOT NULL,
  url TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  read_at INTEGER
);
CREATE INDEX notifications_user ON notifications(user_id, id DESC);
CREATE INDEX notifications_unread ON notifications(user_id) WHERE read_at IS NULL;

CREATE TABLE push_subs (
  endpoint TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL
);
CREATE INDEX push_user ON push_subs(user_id);

CREATE TABLE mod_log (
  id INTEGER PRIMARY KEY,
  actor_id INTEGER NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
`;

// Append new migrations here; never edit one that has shipped.
const MIGRATIONS = [SCHEMA];

export function openDb(dataDir) {
  fs.mkdirSync(path.join(dataDir, 'uploads'), { recursive: true });
  const raw = new DatabaseSync(path.join(dataDir, 'notice.db'));
  raw.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');

  const cache = new Map();
  const stmt = (sql) => {
    let s = cache.get(sql);
    if (!s) cache.set(sql, (s = raw.prepare(sql)));
    return s;
  };
  const db = {
    get: (sql, ...p) => stmt(sql).get(...p),
    all: (sql, ...p) => stmt(sql).all(...p),
    run: (sql, ...p) => stmt(sql).run(...p),
    // Callbacks must be synchronous.
    tx(fn) {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const out = fn();
        raw.exec('COMMIT');
        return out;
      } catch (err) {
        raw.exec('ROLLBACK');
        throw err;
      }
    },
    setting(key, make) {
      const row = db.get('SELECT value FROM settings WHERE key = ?', key);
      if (row) return row.value;
      const value = make();
      db.run('INSERT INTO settings (key, value) VALUES (?, ?)', key, value);
      return value;
    },
    close: () => raw.close(),
  };

  const { user_version: version } = raw.prepare('PRAGMA user_version').get();
  for (let v = version; v < MIGRATIONS.length; v++) {
    db.tx(() => {
      raw.exec(MIGRATIONS[v]);
      raw.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
  return db;
}
