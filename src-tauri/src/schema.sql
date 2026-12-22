CREATE TABLE IF NOT EXISTS effect_sql_migrations (
  migration_id INTEGER PRIMARY KEY NOT NULL,
  created_at DATETIME NOT NULL DEFAULT current_timestamp,
  name VARCHAR(255) NOT NULL
);
CREATE TABLE IF NOT EXISTS events (
  source_id TEXT NOT NULL,
  id TEXT NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (source_id, id)
) STRICT;
CREATE INDEX IF NOT EXISTS events_by_time ON events (source_id, start_ms, end_ms);
CREATE TABLE IF NOT EXISTS calendars (
  account_id TEXT PRIMARY KEY,
  data TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS pending_writes (
  key INTEGER PRIMARY KEY AUTOINCREMENT,
  data TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS sync_tokens (
  source_id TEXT PRIMARY KEY,
  token TEXT NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS feeds (
  source_id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  color TEXT,
  secret_url TEXT NOT NULL,
  text TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS settings (
  name TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS contacts (
  account_id TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  PRIMARY KEY (account_id, email)
) STRICT;
CREATE TABLE IF NOT EXISTS contact_access (
  account_id TEXT PRIMARY KEY,
  fetched_at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS held (
  source_id TEXT NOT NULL,
  start_ms INTEGER NOT NULL,
  end_ms INTEGER NOT NULL,
  fetched_at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS held_by_source ON held (source_id);
CREATE INDEX IF NOT EXISTS events_tagged ON events (source_id, id) WHERE json_extract(data, '$.tag') IS NOT NULL;
CREATE INDEX IF NOT EXISTS events_location ON events (TRIM(json_extract(data, '$.location'))) WHERE json_extract(data, '$.location') IS NOT NULL;
CREATE TABLE IF NOT EXISTS block_seen (
  source_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (source_id, id)
) STRICT;
CREATE TABLE IF NOT EXISTS block_deletes (
  source_id TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (source_id, id)
) STRICT;
CREATE TABLE IF NOT EXISTS block_records (name TEXT PRIMARY KEY, data TEXT NOT NULL) STRICT;
INSERT OR IGNORE INTO effect_sql_migrations (migration_id, name) VALUES
  (1, 'tables'), (2, 'blocks'), (3, 'indexes'), (4, 'location_index');
