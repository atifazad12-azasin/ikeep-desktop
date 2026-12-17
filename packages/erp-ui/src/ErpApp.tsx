import { useState, type ReactNode } from "react";
import { STANDALONE, type useSync } from "@ikeep/core";
import SalesPage from "./SalesPage";
import PurchasesPage from "./PurchasesPage";
import ReceiptsPage from "./ReceiptsPage";
import MastersPage from "./MastersPage";

export interface ExtraTab { id: string; label: string; render: () => ReactNode }

export default function ErpApp({ sync, extraTabs = [], allow }: { sync: ReturnType<typeof useSync>; extraTabs?: ExtraTab[]; allow?: (tabId: string) => boolean }) {
  const [tab, setTab] = useState("sales");
  const tabs: ExtraTab[] = [
    { id: "sales", label: "Sales", render: () => <SalesPage tick={sync.lastSync} /> },
    { id: "purchases", label: "Purchases", render: () => <PurchasesPage tick={sync.lastSync} /> },
    { id: "receipts", label: "Receipts", render: () => <ReceiptsPage tick={sync.lastSync} /> },
    ...(STANDALONE ? [{ id: "masters", label: "Masters", render: () => <MastersPage /> }] : []),
    ...extraTabs,
    {
      id: "home", label: "Home",
      render: () => (
        <p className="text-xs text-slate-500">
          Local records: {Object.entries(sync.counts).map(([k, v]) => `${k} ${v}`).join(", ") || "-"}
        </p>
      ),
    },
  ].filter((t) => allow?.(t.id) ?? true);
  const cur = tabs.find((t) => t.id === tab) ?? tabs[0];
  return (
    <div>
      <nav className="mb-4 flex gap-4 border-b pb-2 text-sm">
        {tabs.map((t) => (
          <button key={t.id} className={t.id === cur.id ? "font-medium" : "text-slate-500"} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </nav>
      {cur.render()}
    </div>
  );
}
