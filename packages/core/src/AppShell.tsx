import { useEffect, useState, type ReactNode } from "react";
import { login, logout, restoreSession, type Session } from "./auth";
import { useOnline } from "./online";
import { useSync } from "./sync";
import UpdateBar from "./UpdateBar";
import UsersPage from "./UsersPage";
import { STANDALONE } from "./mode";
import { seedStandalone } from "./seed";
import { createLocalUser, hasLocalUsers, localLogin, localLogout, restoreLocalSession } from "./localauth";

function OnlineBadge({ online }: { online: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-medium ${
        online ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-700"
      }`}
    >
      <span className={`h-2 w-2 rounded-full ${online ? "bg-green-500" : "bg-amber-500"}`} />
      {online ? "Online" : "Offline"}
    </span>
  );
}

const box = "w-full rounded border px-3 py-2";

function Card({ title, online, children }: { title: string; online: boolean; children: ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center">
      <div className="w-80 space-y-3 rounded-xl bg-white p-6 shadow">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">{title}</h1>
          <OnlineBadge online={online} />
        </div>
        {children}
      </div>
    </div>
  );
}

function useSubmit(fn: () => Promise<void>) {
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(""); setBusy(true);
    try { await fn(); } catch (ex) { setErr(ex instanceof Error ? ex.message : String(ex)); } finally { setBusy(false); }
  };
  return { err, busy, submit };
}

function Login({ title, online, onDone }: { title: string; online: boolean; onDone: (s: Session) => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const { err, busy, submit } = useSubmit(async () => {
    onDone(STANDALONE ? await localLogin(email, password) : await login(email, password, online));
  });
  return (
    <Card title={title} online={online}>
      <form onSubmit={submit} className="space-y-3">
        <input className={box} placeholder={STANDALONE ? "Username" : "Email"} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        <input className={box} placeholder="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {err && <p className="text-sm text-red-600">{err}</p>}
        <button disabled={busy} className="w-full rounded bg-slate-900 py-2 text-white disabled:opacity-50">{busy ? "..." : "Login"}</button>
        {!STANDALONE && !online && <p className="text-xs text-slate-500">Offline mode: sirf pehle login kiye hue users.</p>}
      </form>
    </Card>
  );
}

// First run of a standalone install: create the admin account.
function SetupAdmin({ title, online, onDone }: { title: string; online: boolean; onDone: (s: Session) => void }) {
  const [f, setF] = useState({ name: "", username: "", password: "", confirm: "" });
  const { err, busy, submit } = useSubmit(async () => {
    if (f.password !== f.confirm) throw new Error("Password match nahi karte");
    await createLocalUser({ name: f.name, username: f.username, password: f.password, role: "admin" });
    const s = await localLogin(f.username, f.password);
    await seedStandalone();
    onDone(s);
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Card title={`${title} - Admin banayein`} online={online}>
      <form onSubmit={submit} className="space-y-3">
        <input className={box} placeholder="Aap ka naam" value={f.name} onChange={set("name")} autoFocus />
        <input className={box} placeholder="Username" value={f.username} onChange={set("username")} />
        <input className={box} placeholder="Password" type="password" value={f.password} onChange={set("password")} />
        <input className={box} placeholder="Password dobara" type="password" value={f.confirm} onChange={set("confirm")} />
        {err && <p className="text-sm text-red-600">{err}</p>}
        <button disabled={busy} className="w-full rounded bg-slate-900 py-2 text-white disabled:opacity-50">{busy ? "..." : "Create admin"}</button>
      </form>
    </Card>
  );
}

// Shared login + header (sync status, update bar, logout) for every desktop app.
export default function AppShell({ title, children }: { title: string; children: (sync: ReturnType<typeof useSync>, session: Session) => ReactNode }) {
  const online = useOnline();
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [needSetup, setNeedSetup] = useState(false);
  const [showUsers, setShowUsers] = useState(false);

  useEffect(() => {
    (async () => {
      if (STANDALONE) {
        const s = await restoreLocalSession();
        setSession(s);
        if (!s) setNeedSetup(!(await hasLocalUsers()));
      } else {
        setSession(await restoreSession());
      }
    })().catch(() => {}).finally(() => setReady(true));
  }, []);

  const sync = useSync(!STANDALONE && online && !!session && !session.offline);

  if (!ready) return null;
  if (!session) {
    const done = (s: Session) => { setNeedSetup(false); setSession(s); };
    return needSetup ? <SetupAdmin title={title} online={online} onDone={done} /> : <Login title={title} online={online} onDone={done} />;
  }
  const isAdmin = STANDALONE && (session.user as any).role === "admin";

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between border-b bg-white px-4 py-2">
        <span className="font-semibold">{title}</span>
        <div className="flex items-center gap-3">
          <UpdateBar online={online} />
          {!STANDALONE && (
            <>
              <span className="text-xs text-slate-500">
                {sync.syncing ? "Syncing..." : sync.lastSync ? `Synced ${sync.lastSync.slice(11, 19)}` : "Not synced"}
                {sync.pending > 0 && ` · ${sync.pending} pending`}
                {sync.error && ` · ${sync.error}`}
              </span>
              <button className="text-sm text-slate-600 underline" onClick={sync.syncNow}>Sync now</button>
            </>
          )}
          {isAdmin && <button className="text-sm text-slate-600 underline" onClick={() => setShowUsers((v) => !v)}>{showUsers ? "Back" : "Users"}</button>}
          <OnlineBadge online={online} />
          <span className="text-xs text-slate-500">{String((session.user as any).name ?? "")}</span>
          <button className="text-sm text-slate-600 underline"
            onClick={async () => { STANDALONE ? await localLogout() : await logout(); setShowUsers(false); setSession(null); }}>
            Logout
          </button>
        </div>
      </header>
      <main className="flex-1 overflow-auto p-6">
        {isAdmin && showUsers ? <UsersPage currentId={String((session.user as any).id)} /> : children(sync, session)}
      </main>
    </div>
  );
}
