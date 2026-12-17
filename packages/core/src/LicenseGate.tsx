import { useEffect, useState, type ReactNode } from "react";
import { activateLicense, checkLicense, refreshLicense, type LicenseInfo } from "./license";
import { useOnline } from "./online";

// Enabled only when the app is built with VITE_REQUIRE_LICENSE=true (standalone desktop builds).
const ENV = (import.meta as any).env ?? {};
// Dev-only escape hatch for testing standalone mode without a license server: VITE_SKIP_LICENSE=true (ignored in production builds).
const REQUIRED = ENV.VITE_REQUIRE_LICENSE === "true" && !(ENV.DEV && ENV.VITE_SKIP_LICENSE === "true");

export default function LicenseGate({ children }: { children: ReactNode }) {
  const online = useOnline();
  const [info, setInfo] = useState<LicenseInfo | null>(null);
  const [key, setKey] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (REQUIRED) checkLicense().then(setInfo); }, []);
  useEffect(() => {
    if (REQUIRED && online) refreshLicense().then(() => checkLicense()).then(setInfo);
  }, [online]);

  if (!REQUIRED) return <>{children}</>;
  if (!info) return null;
  if (info.valid) return <>{children}</>;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(""); setBusy(true);
    try {
      const r = await activateLicense(key);
      if (!r.valid) setErr(r.reason ?? "License valid nahi");
      setInfo(r);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : String(ex));
    } finally { setBusy(false); }
  };

  return (
    <div className="flex h-full items-center justify-center">
      <form onSubmit={submit} className="w-96 space-y-3 rounded-xl bg-white p-6 shadow">
        <h1 className="text-lg font-semibold">License Activation</h1>
        {info.reason && <p className="text-sm text-amber-700">{info.reason}</p>}
        <input className="w-full rounded border px-3 py-2 font-mono tracking-wider" placeholder="XXXX-XXXX-XXXX-XXXX"
          value={key} onChange={(e) => setKey(e.target.value.toUpperCase())} autoFocus />
        {err && <p className="text-sm text-red-600">{err}</p>}
        <button disabled={busy || !online || key.length < 10} className="w-full rounded bg-slate-900 py-2 text-white disabled:opacity-50">
          {busy ? "..." : "Activate"}
        </button>
        {!online && <p className="text-xs text-slate-500">Activation ke liye internet zaroori hai.</p>}
      </form>
    </div>
  );
}
