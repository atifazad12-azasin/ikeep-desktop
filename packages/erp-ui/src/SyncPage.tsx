import { RefreshCw } from "lucide-react";
import type { useSync } from "@ikeep/core";

export default function SyncPage({ sync }: { sync: ReturnType<typeof useSync> }) {
  const entries = Object.entries(sync.counts);
  return (
    <div className="space-y-4">
      <div className="ik-card flex items-center justify-between">
        <div>
          <div className="font-semibold">{sync.syncing ? "Syncing..." : sync.lastSync ? `Last sync: ${new Date(sync.lastSync).toLocaleString()}` : "Abhi tak sync nahi hua"}</div>
          <div className="text-sm text-slate-500">{sync.pending} change(s) server ko bhejne baqi</div>
          {sync.error && <div className="mt-1 text-sm text-red-600">{sync.error}</div>}
        </div>
        <button className="ik-btn primary" onClick={sync.syncNow} disabled={sync.syncing}><RefreshCw />Sync now</button>
      </div>
      <div className="ik-grid ik-stats">
        {entries.length ? entries.map(([k, v]) => (
          <div key={k} className="ik-card ik-stat"><div><div className="lbl">{k.replace(/_/g, " ")}</div><div className="val">{v}</div></div></div>
        )) : <div className="ik-empty">Local records: -</div>}
      </div>
    </div>
  );
}
