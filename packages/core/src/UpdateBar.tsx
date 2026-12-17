import { useEffect, useState } from "react";
import { checkUpdate, installUpdate, maybeDailyBackup, type UpdateInfo } from "./updater";

export default function UpdateBar({ online }: { online: boolean }) {
  const [upd, setUpd] = useState<UpdateInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => { maybeDailyBackup().catch(() => {}); }, []);

  useEffect(() => {
    if (!online) return;
    let off = false;
    const run = () => checkUpdate().then((u) => !off && setUpd(u)).catch(() => {});
    run();
    const t = setInterval(run, 6 * 3600 * 1000);
    return () => { off = true; clearInterval(t); };
  }, [online]);

  if (!upd) return null;
  const go = async () => {
    setErr(""); setBusy(true);
    try { await installUpdate(setPct); } catch (e) { setErr(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };
  return (
    <span className="flex items-center gap-2 text-xs">
      <span className="rounded bg-blue-100 px-2 py-1 text-blue-800">Update {upd.version}</span>
      <button disabled={busy} className="underline disabled:opacity-50" onClick={go}>
        {busy ? `Installing${pct != null ? ` ${pct}%` : "..."}` : "Install & restart"}
      </button>
      {err && <span className="text-red-600">{err}</span>}
    </span>
  );
}
