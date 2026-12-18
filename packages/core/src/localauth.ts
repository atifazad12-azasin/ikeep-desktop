import { getDb } from "./db";
import { checkHash, makeHash, type Session } from "./auth";

// Standalone clients: users/roles live only in the local encrypted DB (PBKDF2 hashes, never plain passwords).
export type LocalRole = "admin" | "cashier" | "hr";
export const LOCAL_ROLES: LocalRole[] = ["admin", "cashier", "hr"];
export interface LocalUser { id: string; username: string; name: string; role: LocalRole; active: number; created_at: string }

// which top-level tabs each role may open (tab ids of ErpApp; "hrm" = HRM tab)
const ACCESS: Record<LocalRole, string[] | "all"> = { admin: "all", cashier: ["dashboard", "sales", "receipts", "home"], hr: ["hrm", "home"] };

export function canAccess(s: Session | null, tab: string): boolean {
  const u = s?.user as any;
  if (!u?.local) return true; // online-account users: server decides
  const a = ACCESS[u.role as LocalRole];
  return a === "all" || !!a?.includes(tab);
}

const SESSION_KEY = "local_session_user";
let fails = 0, lockUntil = 0;

async function metaSet(key: string, value: string | null) {
  const db = await getDb();
  if (value === null) await db.execute(`DELETE FROM meta WHERE key=$1`, [key]);
  else await db.execute(`INSERT INTO meta (key,value) VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET value=$2`, [key, value]);
}

const toSession = (u: LocalUser): Session => ({
  token: null,
  offline: true, // keeps sync off
  user: { id: u.id, email: u.username, username: u.username, name: u.name, role: u.role, local: true },
});

export async function hasLocalUsers(): Promise<boolean> {
  const db = await getDb();
  return (await db.select<{ n: number }[]>(`SELECT count(*) AS n FROM local_users`))[0].n > 0;
}

export async function listLocalUsers(): Promise<LocalUser[]> {
  const db = await getDb();
  return db.select<LocalUser[]>(`SELECT id,username,name,role,active,created_at FROM local_users ORDER BY created_at`);
}

export async function createLocalUser(i: { username: string; name: string; role: LocalRole; password: string }): Promise<void> {
  const username = i.username.trim().toLowerCase();
  if (!i.name.trim()) throw new Error("Naam likhein");
  if (!/^[a-z0-9._-]{3,}$/.test(username)) throw new Error("Username kam az kam 3 harf (a-z, 0-9 . _ -)");
  if (i.password.length < 6) throw new Error("Password kam az kam 6 harf ka ho");
  if (!LOCAL_ROLES.includes(i.role)) throw new Error("Role durust nahi");
  const db = await getDb();
  if ((await db.select<any[]>(`SELECT 1 FROM local_users WHERE username=$1`, [username])).length) throw new Error("Ye username pehle se maujood hai");
  await db.execute(
    `INSERT INTO local_users (id,username,name,role,pw_hash,active,created_at) VALUES ($1,$2,$3,$4,$5,1,$6)`,
    [crypto.randomUUID(), username, i.name.trim(), i.role, await makeHash(i.password), new Date().toISOString()],
  );
}

async function otherActiveAdmins(id: string) {
  const db = await getDb();
  return (await db.select<{ n: number }[]>(`SELECT count(*) AS n FROM local_users WHERE role='admin' AND active=1 AND id<>$1`, [id]))[0].n;
}

export async function setLocalUserActive(id: string, active: boolean): Promise<void> {
  const db = await getDb();
  const u = (await db.select<LocalUser[]>(`SELECT * FROM local_users WHERE id=$1`, [id]))[0];
  if (!u) return;
  if (!active && u.role === "admin" && !(await otherActiveAdmins(id))) throw new Error("Akhri active admin band nahi ho sakta");
  await db.execute(`UPDATE local_users SET active=$1 WHERE id=$2`, [active ? 1 : 0, id]);
}

export async function resetLocalPassword(id: string, password: string): Promise<void> {
  if (password.length < 6) throw new Error("Password kam az kam 6 harf ka ho");
  const db = await getDb();
  await db.execute(`UPDATE local_users SET pw_hash=$1 WHERE id=$2`, [await makeHash(password), id]);
}

export async function localLogin(username: string, password: string): Promise<Session> {
  if (Date.now() < lockUntil) throw new Error(`Bohat ghalat koshishein - ${Math.ceil((lockUntil - Date.now()) / 1000)} second baad try karein`);
  const db = await getDb();
  const rows = await db.select<(LocalUser & { pw_hash: string })[]>(`SELECT * FROM local_users WHERE username=$1 AND active=1`, [username.trim().toLowerCase()]);
  if (!rows.length || !(await checkHash(password, rows[0].pw_hash))) {
    if (++fails >= 5) { fails = 0; lockUntil = Date.now() + 30_000; }
    throw new Error("Username ya password ghalat hai");
  }
  fails = 0;
  await metaSet(SESSION_KEY, rows[0].id);
  return toSession(rows[0]);
}

export async function restoreLocalSession(): Promise<Session | null> {
  const db = await getDb();
  const m = await db.select<{ value: string }[]>(`SELECT value FROM meta WHERE key=$1`, [SESSION_KEY]);
  if (!m.length) return null;
  const u = (await db.select<LocalUser[]>(`SELECT id,username,name,role,active,created_at FROM local_users WHERE id=$1 AND active=1`, [m[0].value]))[0];
  return u ? toSession(u) : null;
}

export const localLogout = () => metaSet(SESSION_KEY, null);
