import { useEffect, useState } from "react";
import { addPartyTxn, addStockMove, deleteRecord, listRecords, localStock, partyBalances, saveRecord, tx } from "@ikeep/core";

type Kind = "customers" | "suppliers" | "products";
const inp = "rounded border px-2 py-1";
const num = (v: string) => (v.trim() === "" ? 0 : Number(v));

const FIELDS: Record<Kind, { key: string; label: string; numeric?: boolean }[]> = {
  customers: [{ key: "name", label: "Name" }, { key: "phone", label: "Phone" }, { key: "address", label: "Address" }],
  suppliers: [{ key: "name", label: "Name" }, { key: "phone", label: "Phone" }, { key: "address", label: "Address" }],
  products: [
    { key: "name", label: "Name" }, { key: "sku", label: "SKU" }, { key: "barcode", label: "Barcode" },
    { key: "salePrice", label: "Sale price", numeric: true }, { key: "purchasePrice", label: "Purchase price", numeric: true },
    { key: "taxRate", label: "Tax %", numeric: true },
  ],
};

// Standalone master data: customers, suppliers, products (+ opening balance / opening stock).
export default function MastersPage() {
  const [kind, setKind] = useState<Kind>("customers");
  const [rows, setRows] = useState<any[]>([]);
  const [extra, setExtra] = useState<Record<string, number>>({}); // balance (parties) or stock (products)
  const [form, setForm] = useState<Record<string, string>>({});
  const [track, setTrack] = useState(true);
  const [opening, setOpening] = useState("");
  const [editId, setEditId] = useState<string | null>(null);
  const [err, setErr] = useState("");

  const load = async () => {
    setRows(await listRecords(kind));
    setExtra(kind === "products" ? (await localStock()).map : await partyBalances(kind === "customers" ? "customer" : "supplier"));
  };
  const reset = () => { setForm({}); setTrack(true); setOpening(""); setEditId(null); setErr(""); };
  useEffect(() => { reset(); load(); }, [kind]);

  const edit = (r: any) => {
    setEditId(r.id);
    setForm(Object.fromEntries(FIELDS[kind].map((f) => [f.key, r[f.key] == null ? "" : String(r[f.key])])));
    setTrack(r.trackStock !== false);
    setOpening("");
  };

  const save = async () => {
    setErr("");
    try {
      if (!form.name?.trim()) throw new Error("Name likhein");
      const data: Record<string, any> = {};
      for (const f of FIELDS[kind]) data[f.key] = f.numeric ? num(form[f.key] ?? "") : (form[f.key] ?? "").trim();
      if (kind === "products") { data.trackStock = track; data.active = true; }
      const op = num(opening);
      if (!Number.isFinite(op)) throw new Error("Opening raqam durust nahi");
      await tx(async () => {
        const id = await saveRecord(kind, data, editId ?? undefined);
        if (!editId && op !== 0) {
          if (kind === "products") await addStockMove({ productId: id, qty: op, ref: id, kind: "opening" });
          else await addPartyTxn({ partyType: kind === "customers" ? "customer" : "supplier", partyId: id, amount: op, ref: id, kind: "opening" });
        }
      });
      reset(); await load();
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  const remove = async (r: any) => {
    if (!confirm(`"${r.name}" delete karein?`)) return;
    await deleteRecord(kind, r.id); await load();
  };

  const fields = FIELDS[kind];
  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex gap-4 text-sm">
        {(["customers", "suppliers", "products"] as Kind[]).map((k) => (
          <button key={k} className={k === kind ? "font-medium underline" : "text-slate-500"} onClick={() => setKind(k)}>
            {k[0].toUpperCase() + k.slice(1)}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2 rounded-xl bg-white p-3 shadow">
        {fields.map((f) => (
          <input key={f.key} className={`${inp} ${f.key === "name" ? "w-44" : "w-28"}`} placeholder={f.label}
            value={form[f.key] ?? ""} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
        ))}
        {kind === "products" && (
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={track} onChange={(e) => setTrack(e.target.checked)} />Stock track</label>
        )}
        {!editId && (
          <input className={`${inp} w-32`} placeholder={kind === "products" ? "Opening stock" : "Opening balance"} value={opening} onChange={(e) => setOpening(e.target.value)} />
        )}
        <button className="rounded bg-slate-900 px-3 py-1 text-white" onClick={save}>{editId ? "Update" : "Add"}</button>
        {editId && <button className="underline" onClick={reset}>Cancel</button>}
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      <table className="w-full rounded-xl bg-white text-sm shadow">
        <thead>
          <tr className="text-left text-slate-500">
            {fields.map((f) => <th key={f.key} className="p-2">{f.label}</th>)}
            <th>{kind === "products" ? "Stock" : kind === "customers" ? "Receivable" : "Payable"}</th><th></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t">
              {fields.map((f) => <td key={f.key} className="p-2">{r[f.key]}</td>)}
              <td>{kind === "products" && r.trackStock === false ? "-" : Number(extra[r.id] ?? 0).toFixed(kind === "products" ? 0 : 2)}</td>
              <td className="space-x-3 text-right">
                <button className="underline" onClick={() => edit(r)}>Edit</button>
                <button className="text-red-600 underline" onClick={() => remove(r)}>Delete</button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
