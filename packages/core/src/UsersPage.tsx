import { useEffect, useState } from "react";
import { LOCAL_ROLES, createLocalUser, listLocalUsers, resetLocalPassword, setLocalUserActive, type LocalRole, type LocalUser } from "./localauth";

const inp = "rounded border px-2 py-1";

export default function UsersPage({ currentId }: { currentId: string }) {
  const [users, setUsers] = useState<LocalUser[]>([]);
  const [f, setF] = useState({ name: "", username: "", role: "cashier" as LocalRole, password: "" });
  const [reset, setReset] = useState<{ id: string; pw: string } | null>(null);
  const [err, setErr] = useState("");
  const load = () => listLocalUsers().then(setUsers);
  useEffect(() => { load(); }, []);
  const run = async (fn: () => Promise<unknown>) => {
    setErr("");
    try { await fn(); await load(); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <div className="max-w-3xl space-y-4">
      <h2 className="font-semibold">Users (sirf is PC par)</h2>
      <table className="w-full rounded-xl bg-white text-sm shadow">
        <thead><tr className="text-left text-slate-500"><th className="p-2">Name</th><th>Username</th><th>Role</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {users.map((u) => (
            <tr key={u.id} className="border-t">
              <td className="p-2">{u.name}</td><td>{u.username}</td><td>{u.role}</td>
              <td className={u.active ? "text-green-700" : "text-slate-400"}>{u.active ? "active" : "disabled"}</td>
              <td className="space-x-3 py-1 text-right">
                {reset?.id === u.id ? (
                  <>
                    <input type="password" className={`${inp} w-32`} placeholder="New password" value={reset.pw} onChange={(e) => setReset({ id: u.id, pw: e.target.value })} />
                    <button className="underline" onClick={() => run(async () => { await resetLocalPassword(u.id, reset.pw); setReset(null); })}>Save</button>
                  </>
                ) : (
                  <button className="underline" onClick={() => setReset({ id: u.id, pw: "" })}>Reset password</button>
                )}
                {u.id !== currentId && (
                  <button className="underline" onClick={() => run(() => setLocalUserActive(u.id, !u.active))}>{u.active ? "Disable" : "Enable"}</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex flex-wrap items-end gap-2 rounded-xl bg-white p-3 shadow">
        <input className={inp} placeholder="Name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <input className={inp} placeholder="Username" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />
        <select className={inp} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as LocalRole })}>
          {LOCAL_ROLES.map((r) => <option key={r}>{r}</option>)}
        </select>
        <input type="password" className={inp} placeholder="Password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        <button className="rounded bg-slate-900 px-3 py-1 text-white"
          onClick={() => run(async () => { await createLocalUser(f); setF({ name: "", username: "", role: "cashier", password: "" }); })}>Add user</button>
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <p className="text-xs text-slate-500">Admin: sab kuch · Cashier: Sales + Receipts · HR: HRM</p>
    </div>
  );
}
