import { useEffect, useState, type ReactNode } from "react";
import "@fontsource-variable/inter";
import "./theme.css";
import { ChevronsLeft, ChevronsRight, LogOut, RefreshCw, Users, WifiOff } from "lucide-react";
import Logo from "./Logo";
import type { NavItem } from "./nav";
import { hasOfflinePassword, login, loginWithGoogle, logout, setOfflinePassword, restoreSession, type Session } from "./auth";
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
    <div className="ik-login">
      <div className="ik-login-card space-y-3">
        <div className="ik-login-logo"><Logo size={34} /></div>
        <div className="text-center">
          <h1 className="text-xl font-semibold">{title}</h1>
          <p className="mt-1 text-sm text-slate-500">Sign in to continue</p>
        </div>
        <div className="flex justify-center"><OnlineBadge online={online} /></div>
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
  const g = useSubmit(async () => { onDone(await loginWithGoogle()); });
  return (
    <Card title={title} online={online}>
      <form onSubmit={submit} className="space-y-3">
        <input className={box} placeholder={STANDALONE ? "Username" : "Email"} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
        <input className={box} placeholder="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {err && <p className="text-sm text-red-600">{err}</p>}
        <button disabled={busy} className="w-full rounded bg-slate-900 py-2 text-white disabled:opacity-50">{busy ? "..." : "Login"}</button>
        {!STANDALONE && !online && <p className="text-xs text-slate-500">Offline mode: wahi email aur offline password jo pehle online set kiya tha. Google login sirf online chalta hai.</p>}
        {!STANDALONE && online && (
          <>
            <div className="ik-sep">or</div>
            <button type="button" disabled={g.busy} onClick={(e) => g.submit(e as any)} className="flex w-full items-center justify-center gap-2 rounded border py-2 font-medium disabled:opacity-50">
              <svg width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.9 2.4 30.4 0 24 0 14.6 0 6.5 5.4 2.6 13.3l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.7c4.3-4 6.9-9.9 6.9-17.1z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.8-2.9-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C.9 16.5 0 20.1 0 24s.9 7.5 2.6 10.7l7.9-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.7c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.9l-7.9 6.1C6.5 42.6 14.6 48 24 48z"/></svg>
              {g.busy ? "Browser mein Google login karein..." : "Continue with Google"}
            </button>
            {g.err && <p className="text-sm text-red-600">{g.err}</p>}
          </>
        )}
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

// Shown after an online login when no offline password exists yet (always the case for Google-only users).
function OfflinePasswordDialog({ email, onClose }: { email: string; onClose: () => void }) {
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const { err, busy, submit } = useSubmit(async () => {
    if (pw.length < 6) throw new Error("Password kam az kam 6 characters ka rakhein");
    if (pw !== pw2) throw new Error("Dono password match nahi karte");
    await setOfflinePassword(email, pw);
    onClose();
  });
  return (
    <div className="ik-modal">
      <form onSubmit={submit} className="ik-modal-card space-y-3">
        <h2 className="text-lg font-semibold">Offline password set karein</h2>
        <p className="text-sm text-slate-500">Internet na ho to <b>{email}</b> + ye password se login hoga. Ye sirf is computer par rehta hai, server ko nahi bheja jata.</p>
        <input className={box} type="password" placeholder="Offline password" value={pw} onChange={(e) => setPw(e.target.value)} autoFocus />
        <input className={box} type="password" placeholder="Dobara likhein" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        {err && <p className="text-sm text-red-600">{err}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="ik-btn" onClick={onClose}>Baad mein</button>
          <button disabled={busy} className="ik-btn primary">{busy ? "..." : "Save"}</button>
        </div>
      </form>
    </div>
  );
}

const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]?.toUpperCase()).join("") || "U";

// Shared login + frame (sidebar, top bar, sync status) for every desktop app.
// The app passes its sidebar entries in `nav`; the current page id comes back to `children`.
export default function AppShell({ title, nav, children }: {
  title: string;
  nav: NavItem[] | ((s: Session) => NavItem[]);
  children: (sync: ReturnType<typeof useSync>, session: Session, page: string, go: (id: string) => void) => ReactNode;
}) {
  const online = useOnline();
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [needSetup, setNeedSetup] = useState(false);
  const [page, setPage] = useState("");
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem("ikeep_side_collapsed") === "1");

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

  const [pwPrompt, setPwPrompt] = useState(false);
  useEffect(() => {
    if (!session || STANDALONE || session.offline) { setPwPrompt(false); return; }
    const em = String((session.user as any).email ?? "").toLowerCase();
    if (em) hasOfflinePassword(em).then((h) => setPwPrompt(!h)).catch(() => {});
  }, [session]);

  if (!ready) return null;
  if (!session) {
    const done = (s: Session) => { setNeedSetup(false); setPage(""); setSession(s); };
    return needSetup ? <SetupAdmin title={title} online={online} onDone={done} /> : <Login title={title} online={online} onDone={done} />;
  }
  const u = session.user as any;
  const isAdmin = STANDALONE && u.role === "admin";
  const items: NavItem[] = [...(typeof nav === "function" ? nav(session) : nav), ...(isAdmin ? [{ id: "__users", label: "Users", icon: Users, group: "System" }] : [])];
  const cur = items.find((i) => i.id === page) ?? items[0];
  const toggle = () => { const v = !collapsed; setCollapsed(v); localStorage.setItem("ikeep_side_collapsed", v ? "1" : "0"); };
  const doLogout = async () => { STANDALONE ? await localLogout() : await logout(); setPage(""); setSession(null); };

  let lastGroup: string | undefined;
  const syncState = sync.syncing ? { t: "Syncing...", c: "" } : sync.error ? { t: "Sync problem", c: "bad" } : sync.lastSync ? { t: `Synced ${new Date(sync.lastSync).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`, c: "ok" } : { t: "Not synced", c: "warn" };

  return (
    <div className="ik-app">
      {pwPrompt && <OfflinePasswordDialog email={String(u.email ?? "").toLowerCase()} onClose={() => setPwPrompt(false)} />}
      <aside className={`ik-side ${collapsed ? "collapsed" : ""}`}>
        <div className="ik-brand"><Logo size={30} /><span>iKeep</span></div>
        <nav className="ik-nav">
          {items.map((it) => {
            const head = it.group !== lastGroup ? it.group : undefined;
            lastGroup = it.group;
            const Icon = it.icon;
            return (
              <div key={it.id}>
                {head !== undefined && <div className="ik-group">{head}</div>}
                <button className={`ik-item ${cur?.id === it.id ? "active" : ""}`} onClick={() => setPage(it.id)} title={it.label}>
                  <Icon /><span className="ik-label">{it.label}</span>
                </button>
              </div>
            );
          })}
        </nav>
        <div className="ik-side-foot">
          <button className="ik-item" onClick={toggle} title={collapsed ? "Expand" : "Collapse"}>
            {collapsed ? <ChevronsRight /> : <ChevronsLeft />}<span className="ik-label">Collapse</span>
          </button>
        </div>
      </aside>

      <div className="ik-main">
        <header className="ik-top">
          <div>
            <h1>{cur?.label ?? title}</h1>
            <div className="sub">{title}</div>
          </div>
          <div className="ik-right">
            <UpdateBar online={online} />
            {!STANDALONE && (
              <>
                <span className={`ik-pill ${syncState.c}`} title={sync.error ?? ""}>{syncState.t}{sync.pending > 0 && ` · ${sync.pending} pending`}</span>
                <button className={`ik-iconbtn ${sync.syncing ? "ik-spin" : ""}`} onClick={sync.syncNow} title="Sync now"><RefreshCw /></button>
              </>
            )}
            <OnlineBadge online={online} />
            <div className="ik-user">
              <div className="ik-avatar">{initials(String(u.name ?? u.email ?? ""))}</div>
              <div><b>{String(u.name ?? "")}</b><small>{String(u.role ?? u.email ?? "")}</small></div>
              <button className="ik-iconbtn" onClick={doLogout} title="Logout"><LogOut /></button>
            </div>
          </div>
        </header>
        {!STANDALONE && !online && (
          <div className="ik-banner"><WifiOff size={14} style={{ display: "inline", marginRight: 8 }} />Offline mode — kaam local save ho raha hai, internet aane par khud sync ho jayega.</div>
        )}
        <main className="ik-content">
          {cur?.id === "__users" ? <UsersPage currentId={String(u.id)} /> : children(sync, session, cur?.id ?? "", setPage)}
        </main>
      </div>
    </div>
  );
}
