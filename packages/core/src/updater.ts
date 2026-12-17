import { invoke } from "@tauri-apps/api/core";
import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { getDb } from "./db";
import { syncNow } from "./sync";

export interface BackupInfo { name: string; size: number; modified: number }
export interface UpdateInfo { version: string; notes?: string }
export interface GuardResult { rolledBack: boolean; version?: string; error?: string }

const SKIP_KEY = "ikeep_skip_version";
let pending: Update | null = null;

// ---- backups (encrypted file copy, taken by Rust while the DB lock is held) ----
export const backupNow = (label = "manual") => invoke<string>("db_backup", { label });
export const listBackups = () => invoke<BackupInfo[]>("db_backup_list");
export const restoreBackup = (name: string) => invoke<void>("db_restore", { name });

// At most one automatic safety backup per 24h (local safety/rollback only, not a user feature).
export async function maybeDailyBackup(): Promise<void> {
  const db = await getDb();
  const r = await db.select<{ value: string }[]>(`SELECT value FROM meta WHERE key = 'last_auto_backup'`);
  const last = r[0] ? Date.parse(r[0].value) : 0;
  if (Date.now() - last < 24 * 3600 * 1000) return;
  await backupNow("auto");
  await db.execute(
    `INSERT INTO meta (key, value) VALUES ('last_auto_backup', $1) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [new Date().toISOString()],
  );
}

// ---- auto-update ----
export async function checkUpdate(): Promise<UpdateInfo | null> {
  const u = await check();
  if (!u || u.version === localStorage.getItem(SKIP_KEY)) { pending = null; return null; }
  pending = u;
  return { version: u.version, notes: u.body ?? undefined };
}

// sync -> backup -> marker -> download+install -> relaunch. Nothing is touched if the download fails.
export async function installUpdate(onProgress?: (pct: number | null) => void): Promise<void> {
  if (!pending) throw new Error("No update checked");
  const u = pending;
  try { await syncNow(); } catch { /* offline/err: backup below still protects local data */ }
  const backup = await backupNow(`pre-update-${u.version}`);
  await invoke("update_marker_set", { version: u.version, backup });
  let total = 0, got = 0;
  try {
    await u.downloadAndInstall((e) => {
      if (e.event === "Started") total = e.data.contentLength ?? 0;
      else if (e.event === "Progress") { got += e.data.chunkLength; onProgress?.(total ? Math.round((got / total) * 100) : null); }
    });
  } catch (e) {
    await invoke("update_marker_clear");
    throw e;
  }
  await relaunch();
}

// Runs before the app renders. If we just booted into a freshly installed version and the DB cannot be
// opened/migrated -> restore the pre-update backup and skip that version.
// NOTE: only data is rolled back; the installed binary stays (reinstall the previous installer manually).
export async function startupGuard(): Promise<GuardResult> {
  const m = await invoke<{ version: string; backup: string } | null>("update_marker_get");
  if (!m) return { rolledBack: false };
  if ((await getVersion()) !== m.version) {
    await invoke("update_marker_clear"); // installer did not run / was cancelled
    return { rolledBack: false };
  }
  try {
    await getDb();
    await invoke("update_marker_clear");
    return { rolledBack: false };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    localStorage.setItem(SKIP_KEY, m.version);
    try {
      await restoreBackup(m.backup);
      await invoke("update_marker_clear");
      return { rolledBack: true, version: m.version, error };
    } catch (r) {
      await invoke("update_marker_clear");
      return { rolledBack: false, version: m.version, error: `${error} | restore failed: ${r}` };
    }
  }
}
