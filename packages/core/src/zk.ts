import { invoke } from "@tauri-apps/api/core";
import { listRecords } from "./sync";
import { markAttendance } from "./hrm";

export interface ZkPunch { user_id: string; time: string; status: number; punch: number }

export const pullZkPunches = (host: string, port?: number) => invoke<ZkPunch[]>("zk_pull", { host, port });

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/^0+(?=\d)/, "");
const digits = (s: unknown) => norm(String(s ?? "").replace(/\D/g, ""));

// Device user id == employee code (exact, or its numeric part: "EMP-0012" <-> "12").
function matchEmployee(emps: any[], uid: string) {
  const u = norm(uid);
  return emps.find((e) => norm(e.code) === u) ?? (/^\d+$/.test(u) ? emps.find((e) => digits(e.code) === u) : undefined);
}

// Per employee+day: earliest punch = check-in, latest (if different) = check-out. Existing "leave" days are left alone.
export async function importPunches(punches: ZkPunch[], fromDate: string) {
  const emps = (await listRecords<any>("employees")).filter((e) => (e.status ?? "active") === "active");
  const att = await listRecords<any>("hr_attendance");
  const days = new Map<string, { employeeId: string; date: string; times: string[] }>();
  const unmatched = new Set<string>();
  for (const p of punches) {
    const date = p.time.slice(0, 10);
    if (date < fromDate) continue;
    const e = matchEmployee(emps, p.user_id);
    if (!e) { unmatched.add(p.user_id); continue; }
    const k = `${e.id}:${date}`;
    const d = days.get(k) ?? { employeeId: e.id, date, times: [] };
    d.times.push(p.time.slice(11, 16));
    days.set(k, d);
  }
  let imported = 0;
  for (const d of days.values()) {
    const old = att.find((a) => a.employeeId === d.employeeId && String(a.date).slice(0, 10) === d.date);
    if (old?.status === "leave") continue;
    d.times.sort();
    const checkIn = d.times[0], last = d.times[d.times.length - 1];
    await markAttendance({ employeeId: d.employeeId, date: d.date, status: "present", checkIn, checkOut: last !== checkIn ? last : undefined, note: "ZK device" });
    imported++;
  }
  return { imported, punches: punches.length, unmatched: [...unmatched] };
}
