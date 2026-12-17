import { fetch } from "@tauri-apps/plugin-http";
import { invoke } from "@tauri-apps/api/core";
import { getDb } from "./db";
import { API_BASE } from "./online";

export interface SessionUser {
  [k: string]: unknown;
}
export interface Session {
  token: string | null;
  user: SessionUser;
  offline: boolean;
}

// ASSUMPTION: backend endpoint POST /auth/login -> { access_token | token, user }
// Agar alag ho to sirf yahan badlega.
const LOGIN_PATH = "/auth/login";

const TOKEN_KEY = "access_token";
const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map((x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (h: string) => new Uint8Array(h.match(/../g)!.map((x) => parseInt(x, 16)));

// Offline login hash: salted PBKDF2-SHA256 ("salt:hash"), never the plain password.
async function pbkdf2(password: string, salt: Uint8Array): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 210000 }, key, 256);
  return hex(bits);
}
export async function makeHash(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return `${hex(salt)}:${await pbkdf2(password, salt)}`;
}
export async function checkHash(password: string, stored: string): Promise<boolean> {
  const [salt, h] = stored.split(":");
  return !!salt && !!h && (await pbkdf2(password, unhex(salt))) === h;
}

export async function login(email: string, password: string, online: boolean): Promise<Session> {
  const db = await getDb();
  const key = email.trim().toLowerCase();

  if (online) {
    const res = await fetch(`${API_BASE}${LOGIN_PATH}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: key, password }),
    });
    if (!res.ok) throw new Error(res.status === 401 ? "Email ya password ghalat hai" : `Server error ${res.status}`);
    const data = await res.json();
    const token: string = data.access_token ?? data.accessToken ?? data.token;
    const user: SessionUser = data.user ?? {};
    const now = new Date().toISOString();
    const hash = await makeHash(password);
    await db.execute(
      `INSERT INTO user_cache (email,user_json,pw_hash,updated_at) VALUES ($1,$2,$3,$4)
       ON CONFLICT(email) DO UPDATE SET user_json=$2, pw_hash=$3, updated_at=$4`,
      [key, JSON.stringify(user), hash, now],
    );
    await db.execute(
      `INSERT INTO session (id,token,user_json,updated_at) VALUES (1,$1,$2,$3)
       ON CONFLICT(id) DO UPDATE SET token=$1, user_json=$2, updated_at=$3`,
      [null, JSON.stringify(user), now],
    );
    await invoke("secret_set", { name: TOKEN_KEY, value: token }); // token only in Credential Manager
    return { token, user, offline: false };
  }

  // Offline: sirf pehle online login kiye hue user
  const rows = await db.select<{ user_json: string; pw_hash: string }[]>(
    `SELECT user_json, pw_hash FROM user_cache WHERE email=$1`,
    [key],
  );
  if (!rows.length) throw new Error("Offline hain — pehle ek baar online login zaroori hai");
  if (!(await checkHash(password, rows[0].pw_hash))) throw new Error("Email ya password ghalat hai");
  return { token: null, user: JSON.parse(rows[0].user_json), offline: true };
}

export async function restoreSession(): Promise<Session | null> {
  const db = await getDb();
  const rows = await db.select<{ user_json: string }[]>(`SELECT user_json FROM session WHERE id=1`);
  const token = await invoke<string | null>("secret_get", { name: TOKEN_KEY });
  if (!rows.length || !token) return null;
  return { token, user: JSON.parse(rows[0].user_json), offline: false };
}

export async function logout(): Promise<void> {
  const db = await getDb();
  await db.execute(`DELETE FROM session WHERE id=1`);
  await invoke("secret_delete", { name: TOKEN_KEY });
}
