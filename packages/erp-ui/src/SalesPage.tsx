import { useEffect, useMemo, useRef, useState } from "react";
import { STANDALONE, computeTotals, createSale, listRecords, listSales, syncNow, getStock, type SaleLine } from "@ikeep/core";
import { printReceipt } from "./receipt";

export default function SalesPage({ tick }: { tick: unknown }) {
  const [customers, setCustomers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [sales, setSales] = useState<any[]>([]);
  const [customerId, setCustomerId] = useState("");
  const [lines, setLines] = useState<SaleLine[]>([]);
  const [pid, setPid] = useState("");
  const [qty, setQty] = useState("1");
  const [err, setErr] = useState("");
  const [paid, setPaid] = useState(true); // standalone: cash received in full (off = udhaar)
  const [scan, setScan] = useState("");
  const scanRef = useRef<HTMLInputElement>(null);
  const [shop, setShop] = useState(() => localStorage.getItem("ikeep_shop_name") ?? "iKeep");
  const [autoPrint, setAutoPrint] = useState(() => localStorage.getItem("ikeep_auto_print") === "1");
  const [stock, setStock] = useState<{ at: string | null; map: Record<string, number> }>({ at: null, map: {} });

  const reload = async () => {
    setCustomers(await listRecords("customers"));
    setProducts((await listRecords("products")).filter((p: any) => p.active !== false));
    setSales(await listSales());
    setStock(await getStock());
  };
  useEffect(() => { reload(); }, [tick]);
  useEffect(() => {
    if (!customerId && customers.length) {
      const walk = customers.find((c) => /walk/i.test(c.name));
      setCustomerId((walk ?? customers[0]).id);
    }
  }, [customers, customerId]);

  const totals = useMemo(() => computeTotals(lines), [lines]);

  const addProduct = (p: any, q: number) => {
    if (!p || !(q > 0)) return;
    const have = stock.map[p.id];
    const already = lines.filter((l) => l.productId === p.id).reduce((a, l) => a + l.qty, 0);
    if (stock.at && have !== undefined && p.trackStock !== false && already + q > have && !confirm(`Stock kam hai (${have} available). Phir bhi add karein? Server reject kar sakta hai.`)) return;
    setLines((ls) => {
      const i = ls.findIndex((l) => l.productId === p.id);
      if (i >= 0) return ls.map((l, j) => (j === i ? { ...l, qty: l.qty + q } : l));
      return [...ls, { productId: p.id, name: p.name, qty: q, rate: Number(p.salePrice), taxRate: Number(p.taxRate) || 0 }];
    });
    setQty("1");
  };
  const addLine = () => addProduct(products.find((x) => x.id === pid), Number(qty));

  // Barcode scanners act as a keyboard: code + Enter. Match barcode / sku / code (case-insensitive).
  const onScan = () => {
    const code = scan.trim().toLowerCase();
    setScan("");
    if (!code) return;
    const p = products.find((x) => [x.barcode, x.sku, x.code].some((v) => v && String(v).toLowerCase() === code));
    if (!p) { setErr(`Barcode nahi mila: ${code}`); return; }
    setErr("");
    addProduct(p, 1);
  };

  const save = async () => {
    setErr("");
    try {
      const c = customers.find((x) => x.id === customerId);
      if (!c) throw new Error("Customer chunein");
      const id = await createSale({ customerId: c.id, customerName: c.name, lines, cashGiven: STANDALONE && paid ? totals.total : undefined });
      setLines([]);
      await reload();
      if (autoPrint) { const sale = (await listSales()).find((x) => x.id === id); if (sale) printReceipt(sale, shop); }
      scanRef.current?.focus();
      syncNow().then(reload).catch(() => {}); // online ho to foran push
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="space-y-3 rounded-xl bg-white p-4 shadow">
        <h2 className="font-semibold">New Sale (offline OK)</h2>
        {!customers.length || !products.length ? (
          <p className="text-sm text-amber-700">Customers/products abhi sync nahi hue — ek baar online sync karein.</p>
        ) : null}
        {stock.at ? <p className="text-xs text-slate-500">Stock snapshot: {stock.at.slice(0, 16).replace("T", " ")}</p> : <p className="text-xs text-amber-700">Stock snapshot nahi mila — sync ke baad stock dikhega.</p>}
        <select className="w-full rounded border px-2 py-2" value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
          {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <input ref={scanRef} className="w-full rounded border px-3 py-2" placeholder="Barcode scan karein (Enter)" value={scan}
          onChange={(e) => setScan(e.target.value)} onKeyDown={(e) => e.key === "Enter" && onScan()} autoFocus />
        <div className="flex gap-2">
          <select className="flex-1 rounded border px-2 py-2" value={pid} onChange={(e) => setPid(e.target.value)}>
            <option value="">Product...</option>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.salePrice}{stock.at && stock.map[p.id] !== undefined ? ` (stock ${stock.map[p.id]})` : ""}</option>)}
          </select>
          <input className="w-20 rounded border px-2 py-2" value={qty} onChange={(e) => setQty(e.target.value)} />
          <button className="rounded bg-slate-900 px-3 text-white" onClick={addLine}>Add</button>
        </div>
        <table className="w-full text-sm">
          <tbody>
            {lines.map((l, i) => (
              <tr key={i} className="border-b">
                <td>{l.name}</td><td className="text-right">{l.qty} × {l.rate}</td>
                <td className="text-right"><button className="text-red-600" onClick={() => setLines(lines.filter((_, j) => j !== i))}>x</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex items-center justify-between">
          <b>Total: {totals.total.toFixed(2)}</b>
          {STANDALONE && <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={paid} onChange={(e) => setPaid(e.target.checked)} />Naqd wasool</label>}
          <button disabled={!lines.length} className="rounded bg-green-700 px-4 py-2 text-white disabled:opacity-40" onClick={save}>Save sale</button>
        </div>
        {err && <p className="text-sm text-red-600">{err}</p>}
        <div className="flex items-center gap-3 border-t pt-2 text-xs text-slate-600">
          <input className="w-40 rounded border px-2 py-1" value={shop} placeholder="Receipt header"
            onChange={(e) => { setShop(e.target.value); localStorage.setItem("ikeep_shop_name", e.target.value); }} />
          <label className="flex items-center gap-1">
            <input type="checkbox" checked={autoPrint}
              onChange={(e) => { setAutoPrint(e.target.checked); localStorage.setItem("ikeep_auto_print", e.target.checked ? "1" : "0"); }} />
            Save par receipt print
          </label>
        </div>
      </section>

      <section className="rounded-xl bg-white p-4 shadow">
        <h2 className="mb-2 font-semibold">Sales (local)</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-slate-500"><th>Number</th><th>Customer</th><th className="text-right">Total</th><th>Status</th><th></th></tr></thead>
          <tbody>
            {sales.map((s) => (
              <tr key={s.id} className="border-t" title={s.syncError ?? ""}>
                <td>{s.number}</td><td>{s.customerName}</td><td className="text-right">{Number(s.total).toFixed(2)}</td>
                <td className={s.status === "Rejected" ? "text-red-600" : s.synced ? "text-green-700" : "text-amber-700"}>
                  {s.status === "Rejected" ? `Rejected: ${s.syncError}` : s.synced ? s.status : "Queued"}
                </td>
                <td><button className="text-slate-600 underline" onClick={() => printReceipt(s, shop)}>Print</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
