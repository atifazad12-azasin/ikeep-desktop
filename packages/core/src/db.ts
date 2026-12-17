import { invoke } from "@tauri-apps/api/core";

// Same surface as the old tauri-plugin-sql Database, but backed by SQLCipher in Rust
// (key lives in Windows Credential Manager - see packages/core-rs/ikeep.rs).
export interface Database {
  execute(sql: string, params?: unknown[]): Promise<number>;
  select<T = unknown>(sql: string, params?: unknown[]): Promise<T>;
}

const native: Database = {
  execute: (sql, params = []) => invoke<number>("db_execute", { sql, params }),
  select: <T,>(sql: string, params: unknown[] = []) => invoke<T>("db_select", { sql, params }),
};

let _db: Database | null = null;
let _opening: Promise<Database> | null = null;

// P4: encrypted SQLite (%APPDATA%/<bundle id>/ikeep-secure.db). Old plaintext ikeep.db is no longer used.
export function getDb(): Promise<Database> {
  if (_db) return Promise.resolve(_db);
  if (!_opening) {
    _opening = (async () => {
      await invoke("db_open");
      await migrate(native);
      _db = native;
      return native;
    })().catch((e) => { _opening = null; throw e; });
  }
  return _opening;
}

const MIGRATIONS: string[] = [
  `CREATE TABLE IF NOT EXISTS meta (
     key TEXT PRIMARY KEY,
     value TEXT
   )`,
  `CREATE TABLE IF NOT EXISTS session (
     id INTEGER PRIMARY KEY CHECK (id = 1),
     token TEXT,
     user_json TEXT,
     updated_at TEXT
   )`,
  // Offline login ke liye cached credentials (P4 mein keyring + proper hash)
  `CREATE TABLE IF NOT EXISTS user_cache (
     email TEXT PRIMARY KEY,
     user_json TEXT NOT NULL,
     pw_hash TEXT NOT NULL,
     updated_at TEXT NOT NULL
   )`,
  // P1 sync engine ke liye tayyar
  `CREATE TABLE IF NOT EXISTS outbox (
     operation_id TEXT PRIMARY KEY,
     entity TEXT NOT NULL,
     entity_id TEXT NOT NULL,
     op TEXT NOT NULL,
     payload TEXT NOT NULL,
     created_at TEXT NOT NULL,
     attempts INTEGER NOT NULL DEFAULT 0,
     status TEXT NOT NULL DEFAULT 'pending'
   )`,
  `CREATE TABLE IF NOT EXISTS sync_state (
     entity TEXT PRIMARY KEY,
     cursor TEXT
   )`,
  // P1: generic synced master records (JSON row) - dirty=1 means local change not yet pushed
  `CREATE TABLE IF NOT EXISTS records (
     entity TEXT NOT NULL,
     id TEXT NOT NULL,
     data TEXT NOT NULL,
     updated_at TEXT,
     deleted_at TEXT,
     dirty INTEGER NOT NULL DEFAULT 0,
     PRIMARY KEY (entity, id)
   )`,
  `CREATE INDEX IF NOT EXISTS idx_records_entity ON records(entity, deleted_at)`,
  `ALTER TABLE outbox ADD COLUMN error TEXT`,
  // P8: standalone (license) installs - local users/roles
  `CREATE TABLE IF NOT EXISTS local_users (
     id TEXT PRIMARY KEY,
     username TEXT NOT NULL UNIQUE,
     name TEXT NOT NULL,
     role TEXT NOT NULL,
     pw_hash TEXT NOT NULL,
     active INTEGER NOT NULL DEFAULT 1,
     created_at TEXT NOT NULL
   )`,
  // P9: standalone books
  `CREATE TABLE IF NOT EXISTS stock_moves (
     id TEXT PRIMARY KEY, date TEXT NOT NULL, product_id TEXT NOT NULL, qty REAL NOT NULL, ref TEXT, kind TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_stock_product ON stock_moves(product_id)`,
  `CREATE TABLE IF NOT EXISTS party_txns (
     id TEXT PRIMARY KEY, date TEXT NOT NULL, party_type TEXT NOT NULL, party_id TEXT NOT NULL, amount REAL NOT NULL, ref TEXT, kind TEXT NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_party ON party_txns(party_type, party_id)`,
];

async function migrate(db: Database) {
  await db.execute(`CREATE TABLE IF NOT EXISTS _migrations (v INTEGER PRIMARY KEY)`);
  const rows = await db.select<{ v: number }[]>(`SELECT v FROM _migrations`);
  const done = new Set(rows.map((r) => r.v));
  for (let i = 0; i < MIGRATIONS.length; i++) {
    if (done.has(i)) continue;
    await db.execute(MIGRATIONS[i]);
    await db.execute(`INSERT INTO _migrations (v) VALUES ($1)`, [i]);
  }
}
