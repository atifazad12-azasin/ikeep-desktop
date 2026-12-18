import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, CloudUpload, PackageSearch, Plus, ShoppingCart, TrendingUp, Users, Wallet } from "lucide-react";
import { STANDALONE, getStock, listPayments, listPurchases, listRecords, listSales, type useSync } from "@ikeep/core";

const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });
const dkey = (v: unknown) => { const d = new Date(String(v ?? "")); return isNaN(+d) ? "" : d.toLocaleDateString("en-CA"); };
const sum = (a: any[], f: (x: any) => number) => a.reduce((t, x) => t + (f(x) || 0), 0);

function Stat({ label, value, hint, icon: Icon, tone = "" }: { label: string; value: string; hint?: string; icon: any; tone?: string }) {
  return (
    <div className="ik-card ik-stat">
      <div><div className="lbl">{label}</div><div className="val">{value}</div>{hint && <div className="hint">{hint}</div>}</div>
      <div className={`ik-ico ${tone}`}><Icon /></div>
    </div>
  );
}

// Dashboard built only from the local database, so it works fully offline.
export default function DashboardPage({ sync, go }: { sync: ReturnType<typeof useSync>; go: (id: string) => void }) {
  const [sales, setSales] = useState<any[]>([]);
  const [purchases, setPurchases] = useState<any[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [customers, setCustomers] = useState<any[]>([]);
  const [stock, setStock] = useState<{ at: string | null; map: Record<string, number> }>({ at: null, map: {} });

  useEffect(() => {
    (async () => {
      setSales(await listSales());
      setPurchases(await listPurchases());
      setPayments(await listPayments());
      setProducts(await listRecords("products"));
      setCustomers(await listRecords("customers"));
      setStock(await getStock());
    })().catch(() => {});
  }, [sync.lastSync]);

  const d = useMemo(() => {
    const live = (x: any) => x.status !== "Rejected";
    const today = new Date().toLocaleDateString("en-CA");
    const month = today.slice(0, 7);
    const s = sales.filter(live), p = purchases.filter(live), r = payments.filter(live);
    const sToday = s.filter((x) => dkey(x.date) === today);
    const sMonth = s.filter((x) => dkey(x.date).startsWith(month));
    const days = Array.from({ length: 7 }, (_, i) => {
      const dt = new Date(); dt.setDate(dt.getDate() - (6 - i));
      const k = dt.toLocaleDateString("en-CA");
      return { k, label: dt.toLocaleDateString(undefined, { weekday: "short" }), total: sum(s.filter((x) => dkey(x.date) === k), (x) => Number(x.total)) };
    });
    const low = stock.at ? products.filter((x) => x.active !== false && x.trackStock !== false && stock.map[x.id] !== undefined && stock.map[x.id] <= (Number(x.reorderLevel ?? x.minStock) || 0)).length : 0;
    return {
      todayTotal: sum(sToday, (x) => Number(x.total)), todayCount: sToday.length,
      monthTotal: sum(sMonth, (x) => Number(x.total)), monthCount: sMonth.length,
      purchaseMonth: sum(p.filter((x) => dkey(x.date).startsWith(month)), (x) => Number(x.total)),
      received: sum(r.filter((x) => (x.direction ?? "in") === "in" && dkey(x.date ?? x.updatedAt).startsWith(month)), (x) => Number(x.amount)),
      rejected: [...sales, ...purchases, ...payments].filter((x) => x.status === "Rejected").length,
      days, max: Math.max(1, ...days.map((x) => x.total)), low,
    };
  }, [sales, purchases, payments, products, stock]);

  return (
    <div className="space-y-4">
      <div className="ik-qa">
        <button className="ik-btn primary" onClick={() => go("sales")}><Plus />New Sale</button>
        <button className="ik-btn" onClick={() => go("purchases")}><PackageSearch />New Purchase</button>
        <button className="ik-btn" onClick={() => go("receipts")}><Wallet />Receive / Pay</button>
      </div>

      <div className="ik-grid ik-stats">
        <Stat label="Today's Sales" value={fmt(d.todayTotal)} hint={`${d.todayCount} invoice(s)`} icon={ShoppingCart} />
        <Stat label="This Month Sales" value={fmt(d.monthTotal)} hint={`${d.monthCount} invoice(s)`} icon={TrendingUp} tone="green" />
        <Stat label="Purchases (month)" value={fmt(d.purchaseMonth)} icon={PackageSearch} tone="amber" />
        <Stat label="Received (month)" value={fmt(d.received)} icon={Wallet} tone="green" />
        {STANDALONE
          ? <Stat label="Customers" value={String(customers.length)} icon={Users} />
          : <Stat label="Pending Sync" value={String(sync.pending)} hint={d.rejected ? `${d.rejected} rejected` : "all good"} icon={CloudUpload} tone={sync.pending || d.rejected ? "amber" : ""} />}
        <Stat label="Low / Out of Stock" value={stock.at ? String(d.low) : "-"} hint={stock.at ? undefined : "stock snapshot nahi mila"} icon={AlertTriangle} tone={d.low ? "red" : ""} />
      </div>

      <div className="ik-grid" style={{ gridTemplateColumns: "minmax(0,1fr) minmax(0,1fr)" }}>
        <div className="ik-card">
          <h3>Sales — last 7 days</h3>
          <div className="ik-bars">
            {d.days.map((x, i) => (
              <div key={x.k} className={`ik-bar ${i === 6 ? "today" : ""}`} title={`${x.k}: ${fmt(x.total)}`}>
                <span>{x.total ? fmt(x.total) : ""}</span><i style={{ height: `${(x.total / d.max) * 80}%` }} /><span>{x.label}</span>
              </div>
            ))}
          </div>
        </div>
        <div className="ik-card">
          <h3>Recent Sales</h3>
          {sales.length ? (
            <table className="ik-table">
              <thead><tr><th>Number</th><th>Customer</th><th className="r">Total</th><th>Status</th></tr></thead>
              <tbody>
                {sales.slice(0, 7).map((s) => (
                  <tr key={s.id}>
                    <td>{s.number}</td><td>{s.customerName}</td><td className="r">{fmt(Number(s.total))}</td>
                    <td><span className={`ik-badge ${s.status === "Rejected" ? "bad" : s.synced ? "ok" : "warn"}`}>{s.status === "Rejected" ? "Rejected" : s.synced ? s.status : "Queued"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <div className="ik-empty">Abhi koi sale nahi.</div>}
        </div>
      </div>
    </div>
  );
}
