import { useEffect, useState } from "react";
import { createPayment, listPayments, listRecords, syncNow } from "@ikeep/core";

export default function ReceiptsPage({ tick }: { tick: unknown }) {
  const [direction, setDirection] = useState<"in" | "out">("in");
  const [parties, setParties] = useState<any[]>([]);
  const [docs, setDocs] = useState<any[]>([]);
  const [partyId, setPartyId] = useState("");
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<"Cash" | "Bank" | "Online">("Cash");
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");

  const reload = async () => {
    setParties(await listRecords(direction === "in" ? "customers" : "suppliers"));
    setDocs(await listPayments());
  };
  useEffect(() => { setPartyId(""); reload(); }, [tick, direction]);
  useEffect(() => { if (!partyId && parties.length) setPartyId(parties[0].id); }, [parties, partyId]);

  const save = async () => {
    setErr("");
    try {
      const p = parties.find((x) => x.id === partyId);
      if (!p) throw new Error("Party chunein");
      await createPayment({ direction, partyId: p.id, partyName: p.name, amount: Number(amount), mode, note });
      setAmount(""); setNote(""); await reload();
      syncNow().then(reload).catch(() => {});
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <section className="space-y-3 rounded-xl bg-white p-4 shadow">
        <h2 className="font-semibold">{direction === "in" ? "Receipt (customer se)" : "Payment (supplier ko)"} — offline OK</h2>
        <div className="flex gap-2">
          <button className={direction === "in" ? "font-medium underline" : "text-slate-500"} onClick={() => setDirection("in")}>Receipt</button>
          <button className={direction === "out" ? "font-medium underline" : "text-slate-500"} onClick={() => setDirection("out")}>Payment</button>
        </div>
        <select className="w-full rounded border px-2 py-2" value={partyId} onChange={(e) => setPartyId(e.target.value)}>
          {parties.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <div className="flex gap-2">
          <input className="flex-1 rounded border px-2 py-2" placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <select className="rounded border px-2 py-2" value={mode} onChange={(e) => setMode(e.target.value as any)}>
            <option>Cash</option><option>Bank</option><option>Online</option>
          </select>
        </div>
        <input className="w-full rounded border px-2 py-2" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
        <p className="text-xs text-slate-500">Cheque payments sirf online entry se hoti hain.</p>
        <button className="rounded bg-green-700 px-4 py-2 text-white" onClick={save}>Save</button>
        {err && <p className="text-sm text-red-600">{err}</p>}
      </section>
      <section className="rounded-xl bg-white p-4 shadow">
        <h2 className="mb-2 font-semibold">Receipts / Payments (local)</h2>
        <table className="w-full text-sm">
          <thead><tr className="text-left text-slate-500"><th>Number</th><th>Party</th><th className="text-right">Amount</th><th>Status</th></tr></thead>
          <tbody>{docs.map((s) => (
            <tr key={s.id} className="border-t" title={s.syncError ?? ""}>
              <td>{s.number}</td><td>{s.partyName}</td><td className="text-right">{Number(s.amount).toFixed(2)}</td>
              <td className={s.status === "Rejected" ? "text-red-600" : s.synced ? "text-green-700" : "text-amber-700"}>
                {s.status === "Rejected" ? `Rejected: ${s.syncError}` : s.synced ? s.status ?? "Done" : "Queued"}</td>
            </tr>))}</tbody>
        </table>
      </section>
    </div>
  );
}
