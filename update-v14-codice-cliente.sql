-- V14: eseguire UNA SOLA VOLTA su D1 Production dopo il backup.
-- Non modifica né elimina ordini esistenti.
CREATE TABLE IF NOT EXISTS customer_recovery (
  phone_key TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  code_cipher TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
