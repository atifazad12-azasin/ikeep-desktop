import { invoke } from "@tauri-apps/api/core";
import { fetch } from "@tauri-apps/plugin-http";
import { getDb } from "./db";
import { getDeviceId } from "./sync";
import { API_BASE } from "./online";

// Standalone desktop license: server signs a payload (Ed25519) on activation; the app verifies the
// signature natively, works fully offline, and needs an online check-in at least every `graceDays`.

export interface LicensePayload {
  licenseKey: string; customerName: string; appType: "erp" | "hrm" | "erp_hrm"; modules: string[];
  maxDevices: number; graceDays: number; expiresAt: string; deviceId: string; issuedAt: string;
}
export interface LicenseInfo {
  valid: boolean;
  reason?: string;
  payload?: LicensePayload;
  daysLeft?: number;     // until expiresAt
  graceLeft?: number;    // days until an online check-in is required
}

const DAY = 86400000;

async function metaGet(key: string): Promise<string | null> {
  const db = await getDb();
  const r = await db.select<{ value: string }[]>(`SELECT value FROM meta WHERE key=$1`, [key]);
  return r[0]?.value ?? null;
}
async function metaSet(key: string, value: string) {
  const db = await getDb();
  await db.execute(`INSERT INTO meta (key,value) VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET value=$2`, [key, value]);
}

/** Verify the stored license offline. Never throws. */
export async function checkLicense(): Promise<LicenseInfo> {
  try {
    const payloadStr = await metaGet("license_payload");
    const sig = await metaGet("license_sig");
    if (!payloadStr || !sig) return { valid: false, reason: "License activate nahi hai" };
    if (!(await invoke<boolean>("license_verify", { payload: payloadStr, signature: sig }))) {
      return { valid: false, reason: "License file kharab ya tabdeel shuda hai" };
    }
    const p: LicensePayload = JSON.parse(payloadStr);
    if (p.deviceId !== (await getDeviceId())) return { valid: false, reason: "License kisi aur PC ke liye hai" };

    const now = Date.now();
    // clock rollback guard
    const lastSeen = Number(await metaGet("license_last_seen")) || 0;
    if (now < lastSeen - DAY) return { valid: false, reason: "System ki date/time ghalat lagti hai" };
    await metaSet("license_last_seen", String(Math.max(now, lastSeen)));

    const expires = new Date(p.expiresAt).getTime();
    if (now > expires) return { valid: false, reason: "License ki muddat khatam ho gayi", payload: p, daysLeft: 0 };
    const graceEnds = new Date(p.issuedAt).getTime() + p.graceDays * DAY;
    if (now > graceEnds) return { valid: false, reason: "License online verify karna zaroori hai (internet se jorein)", payload: p };
    return { valid: true, payload: p, daysLeft: Math.ceil((expires - now) / DAY), graceLeft: Math.ceil((graceEnds - now) / DAY) };
  } catch (e) {
    return { valid: false, reason: e instanceof Error ? e.message : String(e) };
  }
}

/** Online activation (also the periodic check-in). Throws a readable error on refusal. */
export async function activateLicense(key: string): Promise<LicenseInfo> {
  const deviceId = await getDeviceId();
  const deviceName = await invoke<string>("device_name").catch(() => undefined);
  const res = await fetch(`${API_BASE}/license/activate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ key: key.trim(), deviceId, deviceName }),
  });
  if (!res.ok) {
    let msg = `Server error ${res.status}`;
    try { msg = (await res.json())?.message ?? msg; } catch { /* ignore */ }
    throw new Error(Array.isArray(msg) ? msg.join("; ") : String(msg));
  }
  const { payload, signature } = await res.json();
  if (!(await invoke<boolean>("license_verify", { payload, signature }))) throw new Error("Server ka license signature durust nahi");
  await metaSet("license_payload", payload);
  await metaSet("license_sig", signature);
  await metaSet("license_key", JSON.parse(payload).licenseKey);
  return checkLicense();
}

/** Silent renewal when online (extends the offline grace period). Ignores failures. */
export async function refreshLicense(): Promise<void> {
  const key = await metaGet("license_key");
  if (key) await activateLicense(key).catch(() => undefined);
}
