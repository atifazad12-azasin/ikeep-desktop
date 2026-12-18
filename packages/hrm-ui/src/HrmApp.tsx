import { useEffect, useState } from "react";
import { CalendarCheck, CalendarOff, Users } from "lucide-react";
import type { NavItem } from "@ikeep/core";
import { importPunches, listRecords, markAttendance, pullZkPunches, requestLeave, saveEmployee } from "@ikeep/core";

const day = (v: unknown) => String(v ?? "").slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);
const nameOf = (list: any[], id?: string) => list.find((x) => x.id === id)?.name ?? "-";
const inp = "rounded border px-2 py-1";

function useData(tick: unknown) {
  const [d, setD] = useState<Record<string, any[]>>({});
  const load = async () => {
    const names = ["employees", "hr_departments", "hr_designations", "hr_leave_types", "hr_attendance", "hr_leave_requests"];
    const out: Record<string, any[]> = {};
    for (const n of names) out[n] = await listRecords(n);
    setD(out);
  };
  useEffect(() => { load(); }, [tick]);
  return { d, load };
}

function Employees({ d, load }: { d: Record<string, any[]>; load: () => void }) {
  const [f, setF] = useState({ name: "", phone: "", cnic: "", departmentId: "", designationId: "" });
  const [err, setErr] = useState("");
  const add = async () => {
    if (!f.name.trim()) return setErr("Naam zaroori hai");
    setErr("");
    await saveEmployee({ ...f, name: f.name.trim(), departmentId: f.departmentId || undefined, designationId: f.designationId || undefined });
    setF({ name: "", phone: "", cnic: "", departmentId: "", designationId: "" });
    load();
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 rounded-xl bg-white p-3 shadow">
        <input className={inp} placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className={inp} placeholder="Phone" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} />
        <input className={inp} placeholder="CNIC" value={f.cnic} onChange={(e) => setF({ ...f, cnic: e.target.value })} />
        <select className={inp} value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })}>
          <option value="">Department</option>{d.hr_departments?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        <select className={inp} value={f.designationId} onChange={(e) => setF({ ...f, designationId: e.target.value })}>
          <option value="">Designation</option>{d.hr_designations?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
        <button className="rounded bg-slate-900 px-3 text-white" onClick={add}>Add employee</button>
        {err && <span className="text-sm text-red-600">{err}</span>}
      </div>
      <table className="w-full rounded-xl bg-white text-sm shadow">
        <thead><tr className="text-left text-slate-500"><th className="p-2">Code</th><th>Name</th><th>Department</th><th>Phone</th><th>Status</th><th>Sync</th></tr></thead>
        <tbody>
          {d.employees?.map((e) => (
            <tr key={e.id} className="border-t">
              <td className="p-2">{e.code ?? "(pending)"}</td><td>{e.name}</td>
              <td>{nameOf(d.hr_departments ?? [], e.departmentId)}</td><td>{e.phone}</td><td>{e.status ?? "active"}</td>
              <td>{e.code ? "✓" : "queued"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Attendance({ d, load }: { d: Record<string, any[]>; load: () => void }) {
  const [date, setDate] = useState(today());
  const [draft, setDraft] = useState<Record<string, any>>({});
  const emps = (d.employees ?? []).filter((e) => (e.status ?? "active") === "active");
  const rec = (id: string) => d.hr_attendance?.find((a) => a.employeeId === id && day(a.date) === date);
  const get = (id: string) => ({ status: "present", checkIn: "", checkOut: "", ...(rec(id) ?? {}), ...(draft[`${id}:${date}`] ?? {}) });
  const set = (id: string, patch: any) => setDraft((x) => ({ ...x, [`${id}:${date}`]: { ...get(id), ...patch } }));
  const save = async (id: string) => {
    const v = get(id);
    await markAttendance({ employeeId: id, date, status: v.status, checkIn: v.checkIn || undefined, checkOut: v.checkOut || undefined });
    setDraft((x) => { const n = { ...x }; delete n[`${id}:${date}`]; return n; });
    load();
  };
  const [ip, setIp] = useState(() => localStorage.getItem("ikeep_zk_ip") ?? "");
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const importFromDevice = async () => {
    setMsg(""); setBusy(true);
    try {
      localStorage.setItem("ikeep_zk_ip", ip);
      const [host, port] = ip.trim().split(":");
      const r = await importPunches(await pullZkPunches(host, port ? Number(port) : undefined), date);
      setMsg(`${r.imported} din import hue (${r.punches} punches)${r.unmatched.length ? ` · employee code match nahi: ${r.unmatched.slice(0, 10).join(", ")}` : ""}`);
      load();
    } catch (e) { setMsg(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <input type="date" className={inp} value={date} onChange={(e) => setDate(e.target.value)} />
        <input className={`${inp} w-44`} placeholder="ZK device IP[:port]" value={ip} onChange={(e) => setIp(e.target.value)} />
        <button disabled={busy || !ip.trim()} className="rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-40" onClick={importFromDevice}>
          {busy ? "..." : "Device se import (is date se)"}
        </button>
        {msg && <span className="text-xs text-slate-600">{msg}</span>}
      </div>
      <table className="w-full rounded-xl bg-white text-sm shadow">
        <thead><tr className="text-left text-slate-500"><th className="p-2">Employee</th><th>Status</th><th>In</th><th>Out</th><th>Late (min)</th><th></th></tr></thead>
        <tbody>
          {emps.map((e) => {
            const v = get(e.id), saved = rec(e.id);
            return (
              <tr key={e.id} className="border-t">
                <td className="p-2">{e.code} {e.name}</td>
                <td><select className={inp} value={v.status} onChange={(x) => set(e.id, { status: x.target.value })}>
                  {["present", "absent", "half_day", "leave"].map((s) => <option key={s}>{s}</option>)}</select></td>
                <td><input type="time" className={inp} value={v.checkIn ?? ""} onChange={(x) => set(e.id, { checkIn: x.target.value })} /></td>
                <td><input type="time" className={inp} value={v.checkOut ?? ""} onChange={(x) => set(e.id, { checkOut: x.target.value })} /></td>
                <td>{saved?.lateMinutes ?? "-"}</td>
                <td><button className="rounded bg-green-700 px-3 py-1 text-white" onClick={() => save(e.id)}>Save</button></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {!emps.length && <p className="text-sm text-amber-700">Employees abhi sync nahi hue.</p>}
    </div>
  );
}

function Leave({ d, load }: { d: Record<string, any[]>; load: () => void }) {
  const [f, setF] = useState({ employeeId: "", leaveTypeId: "", fromDate: today(), toDate: today(), reason: "" });
  const [err, setErr] = useState("");
  const submit = async () => {
    if (!f.employeeId || !f.leaveTypeId) return setErr("Employee aur leave type chunein");
    if (f.toDate < f.fromDate) return setErr("To date from date se pehle nahi ho sakti");
    setErr("");
    await requestLeave({ ...f, reason: f.reason || undefined });
    load();
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2 rounded-xl bg-white p-3 shadow">
        <select className={inp} value={f.employeeId} onChange={(e) => setF({ ...f, employeeId: e.target.value })}>
          <option value="">Employee</option>{d.employees?.map((x) => <option key={x.id} value={x.id}>{x.code} {x.name}</option>)}</select>
        <select className={inp} value={f.leaveTypeId} onChange={(e) => setF({ ...f, leaveTypeId: e.target.value })}>
          <option value="">Leave type</option>{d.hr_leave_types?.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
        <input type="date" className={inp} value={f.fromDate} onChange={(e) => setF({ ...f, fromDate: e.target.value })} />
        <input type="date" className={inp} value={f.toDate} onChange={(e) => setF({ ...f, toDate: e.target.value })} />
        <input className={inp} placeholder="Reason" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />
        <button className="rounded bg-slate-900 px-3 text-white" onClick={submit}>Request</button>
        {err && <span className="text-sm text-red-600">{err}</span>}
      </div>
      <p className="text-xs text-slate-500">Approve/reject online hota hai (server balance check karta hai).</p>
      <table className="w-full rounded-xl bg-white text-sm shadow">
        <thead><tr className="text-left text-slate-500"><th className="p-2">Employee</th><th>Type</th><th>From</th><th>To</th><th>Days</th><th>Status</th></tr></thead>
        <tbody>
          {d.hr_leave_requests?.map((r) => (
            <tr key={r.id} className="border-t">
              <td className="p-2">{nameOf(d.employees ?? [], r.employeeId)}</td><td>{nameOf(d.hr_leave_types ?? [], r.leaveTypeId)}</td>
              <td>{day(r.fromDate)}</td><td>{day(r.toDate)}</td><td>{r.days ?? "-"}</td><td>{r.days == null ? "queued" : r.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export const HRM_NAV: NavItem[] = [
  { id: "hrm:employees", label: "Employees", icon: Users, group: "HRM" },
  { id: "hrm:attendance", label: "Attendance", icon: CalendarCheck, group: "HRM" },
  { id: "hrm:leave", label: "Leave", icon: CalendarOff, group: "HRM" },
];

// `page` ("hrm:attendance" ...) comes from the sidebar; without it the old inner tabs are shown.
export default function HrmApp({ tick, onChanged, page }: { tick: unknown; onChanged?: () => void; page?: string }) {
  const [tabState, setTab] = useState<"employees" | "attendance" | "leave">("attendance");
  const tab = (page ? page.replace("hrm:", "") : tabState) as "employees" | "attendance" | "leave";
  const { d, load } = useData(tick);
  const reload = () => { load(); onChanged?.(); };
  return (
    <div className="space-y-4">
      <nav className={`flex gap-4 border-b pb-2 ${page ? "hidden" : ""}`}>
        {(["employees", "attendance", "leave"] as const).map((t) => (
          <button key={t} className={tab === t ? "font-semibold capitalize" : "capitalize text-slate-500"} onClick={() => setTab(t)}>{t}</button>
        ))}
      </nav>
      {tab === "employees" && <Employees d={d} load={reload} />}
      {tab === "attendance" && <Attendance d={d} load={reload} />}
      {tab === "leave" && <Leave d={d} load={reload} />}
    </div>
  );
}
