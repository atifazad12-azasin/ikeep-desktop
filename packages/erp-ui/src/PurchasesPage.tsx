import { useEffect, useState } from "react";
import { createPurchase, listPurchases, listRecords, syncNow, type PurchaseLine } from "@ikeep/core";

export default function PurchasesPage({ tick }: { tick: unknown }) {
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [docs, setDocs] = useState<any[]>([]);
  const [supplierId, setSupplierId] = useState("");
  const [lines, setLines] = useState<PurchaseLine[]>([]);
  const [pid, setPid] = useState("");
  const [qty, setQty] = useState("1");
  const [rate, setRate] = useState("");
  const [err, setErr] = useState("");

  const reload = async () => {
    setSuppliers(await listRecords("suppliers"));
    setProducts((await listRecords("products")).filter((p: any) => p.active !== false));
    setDocs(await listPurchases());
  };
  useEffect(() => { reload(); }, [tick]);
  useEffect(() => { if (!supplierId && suppliers.length) setSupplierId(suppliers[0].id); }, [suppliers, supplierId]);

  const pick = (id: string) => { setPid(id); const p = products.find((x) => x.id === id); if (p) setRate(String(p.purchasePrice ?? "")); };
  const addLine = () => {
    const p = products.find((x) => x.id === pid); const q = Number(qty); const r = Number(rate);
    if (!p || !(q > 0) || !(r >= 0)) return;
    setLines((ls) => [...ls, { productId: p.id, name: p.name, qty: q, rate: r }]);
    setQty("1");
  };
  const total = lines.reduce((s, l) => s + l.qty * l.rate, 0);

  const save = async () => {
    setErr("");
    try {
      const s = suppliers.find((x) => x.id === supplierId);
      if (!s) throw new Error("Supplier chunein");
      await createPurchase({ supplierId: s.id, supplierName: s.name, lines });
      setLines([]); await reload();
      syncNow().then(reload).catch(() => {});
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="space-y-3 rounded-xl bg-white p-4 shadow">
        <h2 className="font-semibold">New Purchase Bill (offline OK)</h2>
        <select className="w-full rounded border px-2 py-2" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
          {suppliers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div className="flex gap-2">
          <select className="flex-1 rounded border px-2 py-2" value={pid} onChange={(e) => pick(e.target.value)}>
            <option value="">Product...</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <input className="w-20 rounded border px-2 py-2" value={qty} onChange={(e) => setQty(e.target.value)} />
          <input className="w-24 rounded border px-2 py-2" placeholder="Rate" value={rate} onChange={(e) => setRate(e.target.value)} />
          <button className="rounded bg-slate-900 px-3 text-white" onClick={addLine}>Add</button>
        </div>
        <table className="w-full text-sm"><tbody>
          {lines.map((l, i) => (
            <tr key={i} className="border-b"><td>{l.name}</td><td className="text-right">{l.qty} × {l.rate}</td>
              <td className="text-right"><button className="text-red-600" onClick={() => setLines(lines.filter((_, j) => j !== i))}>x</button></td></tr>
          ))}
        </tbody></table>
        <div className="flex items-center justify-between">
          <b>Total: {total.toFixed(2)}</b>
          <button disabled={!lines.length} className="rounded bg-green-700 px-4 py-2 text-white disabled:opacity-40" onClick={save}>Save bill</button>
        </div>
        {err && <p className="text-sm text-red-600">{err}</p>}
      </section>
      <section className="rounded-xl bg-white p-4 shadow">
        <h2 className="mb-2 font-semibold">Purchases (local)</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-slate-500"><th>Number</th><th>Supplier</th><th className="text-right">Total</th><th>Status</th></tr></thead>
          <tbody>{docs.map((s) => (
            <tr key={s.id} className="border-t" title={s.syncError ?? ""}>
              <td>{s.number}</td><td>{s.supplierName}</td><td className="text-right">{Number(s.total).toFixed(2)}</td>
              <td className={s.status === "Rejected" ? "text-red-600" : s.synced ? "text-green-700" : "text-amber-700"}>
                {s.status === "Rejected" ? `Rejected: ${s.syncError}` : s.synced ? s.status : "Queued"}</td>
            </tr>))}</tbody>
        </table>
      </section>
    </div>
  );
}
