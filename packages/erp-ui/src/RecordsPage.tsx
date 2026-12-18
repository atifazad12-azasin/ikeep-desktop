import { useEffect, useMemo, useState } from "react";
import { getStock, listRecords } from "@ikeep/core";

type Entity = "customers" | "suppliers" | "products";
const COLS: Record<Entity, { key: string; label: string; right?: boolean }[]> = {
  customers: [{ key: "name", label: "Name" }, { key: "phone", label: "Phone" }, { key: "address", label: "Address" }],
  suppliers: [{ key: "name", label: "Name" }, { key: "phone", label: "Phone" }, { key: "address", label: "Address" }],
  products: [{ key: "name", label: "Name" }, { key: "sku", label: "SKU" }, { key: "barcode", label: "Barcode" }, { key: "salePrice", label: "Sale price", right: true }],
};

// Read-only list of the master data synced from the server (works offline).
export default function RecordsPage({ entity, tick }: { entity: Entity; tick: unknown }) {
  const [rows, setRows] = useState<any[]>([]);
  const [stock, setStock] = useState<Record<string, number>>({});
  const [q, setQ] = useState("");
  useEffect(() => {
    (async () => {
      setRows(await listRecords(entity));
      if (entity === "products") setStock((await getStock()).map);
    })().catch(() => {});
  }, [entity, tick]);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? rows.filter((r) => COLS[entity].some((c) => String(r[c.key] ?? "").toLowerCase().includes(s))) : rows;
  }, [rows, q, entity]);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <input className="ik-search" placeholder="Search..." value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="text-sm text-slate-500">{shown.length} record(s)</span>
      </div>
      <div className="ik-card" style={{ padding: 0 }}>
        {shown.length ? (
          <table className="ik-table">
            <thead>
              <tr>
                {COLS[entity].map((c) => <th key={c.key} className={c.right ? "r" : ""} style={{ padding: "10px 14px" }}>{c.label}</th>)}
                {entity === "products" && <th className="r" style={{ padding: "10px 14px" }}>Stock</th>}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id}>
                  {COLS[entity].map((c) => <td key={c.key} className={c.right ? "r" : ""} style={{ padding: "10px 14px" }}>{r[c.key] ?? "-"}</td>)}
                  {entity === "products" && <td className="r" style={{ padding: "10px 14px" }}>{stock[r.id] ?? "-"}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        ) : <div className="ik-empty">Koi record nahi — ek baar online sync karein.</div>}
      </div>
    </div>
  );
}
