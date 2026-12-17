import { useCallback, useEffect, useRef, useState } from "react";
import { STANDALONE } from "./mode";
import { localStock } from "./ledger";
import { fetch } from "@tauri-apps/plugin-http";
import { invoke } from "@tauri-apps/api/core";
import { getDb } from "./db";
import { API_BASE } from "./online";

// Master entities pulled from the server (same keys as backend ENTITIES).
export const SYNC_ENTITIES = ["categories", "units", "customers", "suppliers", "products", "warehouses"] as const;
const PULL_LIMIT = 500;
const PUSH_BATCH = 100;
const MAX_ATTEMPTS = 5;
// Push-only documents: server outcome is patched onto the local copy (never pulled back).
const DOC_ENTITIES = new Set(["sales_docs", "purchase_docs", "receipts", "supplier_payments"]);

export class AuthExpiredError extends Error {}

async function getToken(): Promise<string> {
  const t = await invoke<string | null>("secret_get", { name: "access_token" });
  if (!t) throw new AuthExpiredError("Login zaroori hai");
  return t;
}

export async function getDeviceId(): Promise<string> {
  const db = await getDb();
  const r = await db.select<{ value: string }[]>(`SELECT value FROM meta WHERE key='device_id'`);
  if (r.length) return r[0].value;
  const id = crypto.randomUUID();
  await db.execute(`INSERT INTO meta (key,value) VALUES ('device_id',$1)`, [id]);
  return id;
}

async function api(path: string, init: { method?: string; body?: unknown } = {}) {
  const token = await getToken();
  const res = await fetch(`${API_BASE}${path}`, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (res.status === 401) throw new AuthExpiredError("Session expire — dobara login karein");
  if (!res.ok) {
    let msg = `Server error ${res.status}`;
    try { msg = (await res.json())?.message ?? msg; } catch { /* ignore */ }
    throw new Error(Array.isArray(msg) ? msg.join("; ") : String(msg));
  }
  return res.json();
}

// ---------- local writes (UI calls these; works fully offline) ----------

/** Save a master record locally and queue it for push. Returns the record id. */
export async function saveRecord(entity: string, data: Record<string, any>, id?: string): Promise<string> {
  const db = await getDb();
  const rid = id ?? crypto.randomUUID();
  const now = new Date().toISOString();
  const row = { ...data, id: rid, updatedAt: now };
  await db.execute(
    `INSERT INTO records (entity,id,data,updated_at,deleted_at,dirty) VALUES ($1,$2,$3,$4,NULL,1)
     ON CONFLICT(entity,id) DO UPDATE SET data=$3, updated_at=$4, dirty=1`,
    [entity, rid, JSON.stringify(row), now],
  );
  await enqueue(entity, rid, "upsert", data, now);
  return rid;
}

export async function deleteRecord(entity: string, id: string, reason?: string): Promise<void> {
  const db = await getDb();
  const now = new Date().toISOString();
  await db.execute(`UPDATE records SET deleted_at=$3, updated_at=$3, dirty=1 WHERE entity=$1 AND id=$2`, [entity, id, now]);
  await enqueue(entity, id, "delete", { reason }, now);
}

export async function listRecords<T = any>(entity: string): Promise<T[]> {
  const db = await getDb();
  const rows = await db.select<{ data: string }[]>(
    `SELECT data FROM records WHERE entity=$1 AND deleted_at IS NULL ORDER BY updated_at DESC`, [entity]);
  return rows.map((r) => JSON.parse(r.data));
}

export async function enqueue(entity: string, id: string, op: "upsert" | "delete", payload: unknown, clientTs: string) {
  const db = await getDb();
  await db.execute(
    `INSERT INTO outbox (operation_id,entity,entity_id,op,payload,created_at,attempts,status) VALUES ($1,$2,$3,$4,$5,$6,0,'pending')`,
    [crypto.randomUUID(), entity, id, op, JSON.stringify({ payload, client_updated_at: clientTs }), clientTs],
  );
}

export async function pendingCount(): Promise<number> {
  const db = await getDb();
  const r = await db.select<{ n: number }[]>(`SELECT COUNT(*) n FROM outbox WHERE status='pending'`);
  return r[0]?.n ?? 0;
}

export async function recordCounts(): Promise<Record<string, number>> {
  const db = await getDb();
  const r = await db.select<{ entity: string; n: number }[]>(
    `SELECT entity, COUNT(*) n FROM records WHERE deleted_at IS NULL GROUP BY entity`);
  return Object.fromEntries(r.map((x) => [x.entity, x.n]));
}

// ---------- push ----------

async function pushOutbox(): Promise<void> {
  const db = await getDb();
  const deviceId = await getDeviceId();
  for (;;) {
    const rows = await db.select<{ operation_id: string; entity: string; entity_id: string; op: string; payload: string; attempts: number }[]>(
      `SELECT operation_id,entity,entity_id,op,payload,attempts FROM outbox WHERE status='pending' ORDER BY created_at, rowid LIMIT ${PUSH_BATCH}`);
    if (!rows.length) return;
    const operations = rows.map((r) => {
      const p = JSON.parse(r.payload);
      return { operation_id: r.operation_id, entity: r.entity, entity_id: r.entity_id, op: r.op, payload: p.payload, client_updated_at: p.client_updated_at };
    });
    const { results } = await api("/sync/push", { method: "POST", body: { deviceId, operations } });
    let progressed = false;
    for (const res of results as { operation_id: string; status: string; error?: string; serverRow?: any }[]) {
      const row = rows.find((r) => r.operation_id === res.operation_id);
      if (!row) continue;
      if (res.status === "applied" || res.status === "stale" || res.status === "rejected") {
        progressed = true;
        await db.execute(`UPDATE outbox SET status=$2, error=$3 WHERE operation_id=$1`,
          [res.operation_id, res.status === "rejected" ? "rejected" : "done", res.error ?? null]);
        // Server version wins on stale/rejected: clear dirty so next pull overwrites local.
        const left = await db.select<{ n: number }[]>(
          `SELECT COUNT(*) n FROM outbox WHERE status='pending' AND entity=$1 AND entity_id=$2`, [row.entity, row.entity_id]);
        if (!left[0].n) await db.execute(`UPDATE records SET dirty=0 WHERE entity=$1 AND id=$2`, [row.entity, row.entity_id]);
        if (DOC_ENTITIES.has(row.entity)) {
          // push-only entity: reflect server outcome on the local document
          const rejected = res.status === "rejected";
          await patchRecord(row.entity, row.entity_id, rejected
            ? { status: "Rejected", syncError: res.error ?? "Rejected" }
            : { ...(res.serverRow ?? {}), synced: true, syncError: null });
        } else if (res.status === "stale" && res.serverRow) await applyServerRow(row.entity, res.serverRow, true);
      } else {
        // 'error' (transient): retry later, give up after MAX_ATTEMPTS
        const failed = row.attempts + 1 >= MAX_ATTEMPTS;
        await db.execute(`UPDATE outbox SET attempts=attempts+1, status=$2, error=$3 WHERE operation_id=$1`,
          [res.operation_id, failed ? "failed" : "pending", res.error ?? null]);
        if (!failed) return; // stop; next sync cycle retries in order
        progressed = true;
      }
    }
    if (!progressed) return;
  }
}

// ---------- pull ----------

export async function patchRecord(entity: string, id: string, patch: Record<string, any>) {
  const db = await getDb();
  const r = await db.select<{ data: string }[]>(`SELECT data FROM records WHERE entity=$1 AND id=$2`, [entity, id]);
  if (!r.length) return;
  await db.execute(`UPDATE records SET data=$3 WHERE entity=$1 AND id=$2`, [entity, id, JSON.stringify({ ...JSON.parse(r[0].data), ...patch })]);
}

// attendance has a natural key (employee+day); every other entity uses the server id
function recordKey(entity: string, row: any): string {
  return entity === "hr_attendance" ? `${row.employeeId}:${String(row.date).slice(0, 10)}` : row.id;
}

async function applyServerRow(entity: string, row: any, force = false) {
  const db = await getDb();
  const key = recordKey(entity, row);
  const local = await db.select<{ dirty: number }[]>(`SELECT dirty FROM records WHERE entity=$1 AND id=$2`, [entity, key]);
  if (!force && local[0]?.dirty) return; // local unsent change wins until pushed (LWW resolved on server)
  await db.execute(
    `INSERT INTO records (entity,id,data,updated_at,deleted_at,dirty) VALUES ($1,$2,$3,$4,$5,0)
     ON CONFLICT(entity,id) DO UPDATE SET data=$3, updated_at=$4, deleted_at=$5, dirty=0`,
    [entity, key, JSON.stringify({ ...row, id: key }), row.updatedAt ?? null, row.deletedAt ?? null],
  );
}

async function pullAll(): Promise<void> {
  const db = await getDb();
  for (;;) {
    const cur = await db.select<{ entity: string; cursor: string | null }[]>(`SELECT entity,cursor FROM sync_state`);
    const cursors: Record<string, string> = {};
    for (const c of cur) if (c.cursor) cursors[c.entity] = c.cursor;
    const q = `cursors=${encodeURIComponent(JSON.stringify(cursors))}&limit=${PULL_LIMIT}`;
    const data = await api(`/sync/changes?${q}`);
    let more = false;
    for (const [entity, ch] of Object.entries<any>(data.changes ?? {})) {
      for (const row of ch.rows) await applyServerRow(entity, row);
      if (ch.cursor) {
        await db.execute(
          `INSERT INTO sync_state (entity,cursor) VALUES ($1,$2) ON CONFLICT(entity) DO UPDATE SET cursor=$2`, [entity, ch.cursor]);
      }
      if (ch.hasMore) more = true;
    }
    if (!more) return;
  }
}

// ---------- stock snapshot (for offline POS hints) ----------

/** Pull current stock per product from the server and keep it in meta. */
export async function refreshStock(): Promise<void> {
  const db = await getDb();
  const map = await api("/sync/stock");
  await db.execute(`INSERT INTO meta (key,value) VALUES ('stock_snapshot',$1) ON CONFLICT(key) DO UPDATE SET value=$1`,
    [JSON.stringify({ at: new Date().toISOString(), map })]);
}

/** Last known stock minus quantities in not-yet-synced local sales. Purchases are not added (conservative). */
export async function getStock(): Promise<{ at: string | null; map: Record<string, number> }> {
  if (STANDALONE) return localStock(); // standalone: stock comes from the local ledger
  const db = await getDb();
  const r = await db.select<{ value: string }[]>(`SELECT value FROM meta WHERE key='stock_snapshot'`);
  const snap = r.length ? JSON.parse(r[0].value) : { at: null, map: {} };
  const map: Record<string, number> = { ...snap.map };
  const queued = await listRecords<any>("sales_docs");
  for (const s of queued) {
    if (s.synced || s.status === "Rejected") continue;
    for (const l of s.lines ?? []) map[l.productId] = (map[l.productId] ?? 0) - Number(l.qty);
  }
  return { at: snap.at, map };
}

let running: Promise<void> | null = null;
/** One full cycle: push outbox, then pull changes. Concurrent calls share one run. */
export function syncNow(): Promise<void> {
  if (STANDALONE) return Promise.resolve(); // no server in standalone builds
  if (!running) running = (async () => { await pushOutbox(); await pullAll(); await refreshStock().catch(() => {}); })().finally(() => { running = null; });
  return running;
}

// ---------- React hook ----------

export function useSync(enabled: boolean, intervalMs = 30000) {
  const [syncing, setSyncing] = useState(false);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(0);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const alive = useRef(true);

  const run = useCallback(async () => {
    if (!alive.current) return;
    setSyncing(true);
    try {
      await syncNow();
      if (alive.current) { setLastSync(new Date().toISOString()); setError(null); }
    } catch (e) {
      if (alive.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (alive.current) { setSyncing(false); setPending(await pendingCount()); setCounts(await recordCounts()); }
    }
  }, []);

  useEffect(() => {
    alive.current = true;
    pendingCount().then(setPending).catch(() => {});
    recordCounts().then(setCounts).catch(() => {});
    if (!enabled) return () => { alive.current = false; };
    run();
    const id = setInterval(run, intervalMs);
    return () => { alive.current = false; clearInterval(id); };
  }, [enabled, intervalMs, run]);

  return { syncing, lastSync, error, pending, counts, syncNow: run };
}
