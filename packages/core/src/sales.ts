import { getDb } from "./db";
import { enqueue, getDeviceId, listRecords } from "./sync";
import { STANDALONE } from "./mode";
import { addPartyTxn, addStockMove, tx } from "./ledger";

// Offline sales: the desktop only QUEUES the document. The server posts stock + ledger
// (single accounting engine) when it syncs. Each device has its own number prefix so
// offline numbers never collide: SI-<DEV4>-0001.

export interface SaleLine { productId: string; name: string; qty: number; rate: number; discount?: number; taxRate?: number }
export interface SaleInput {
  customerId: string;
  customerName: string;
  lines: SaleLine[];
  discount?: number;
  receiverName?: string;
  cashGiven?: number;
}

export function computeTotals(lines: SaleLine[], docDiscount = 0) {
  let sub = 0, tax = 0;
  for (const l of lines) {
    const net = l.qty * l.rate - (l.discount ?? 0);
    sub += net;
    tax += (net * (l.taxRate ?? 0)) / 100;
  }
  return { subTotal: sub, tax, total: Math.max(0, sub - docDiscount + tax) };
}

async function nextLocalNumber(): Promise<string> {
  const db = await getDb();
  const dev = (await getDeviceId()).replace(/-/g, "").slice(0, 4).toUpperCase();
  const r = await db.select<{ value: string }[]>(`SELECT value FROM meta WHERE key='sale_seq'`);
  const n = (r.length ? parseInt(r[0].value, 10) : 0) + 1;
  await db.execute(`INSERT INTO meta (key,value) VALUES ('sale_seq',$1) ON CONFLICT(key) DO UPDATE SET value=$1`, [String(n)]);
  return `SI-${dev}-${String(n).padStart(4, "0")}`;
}

export async function createSale(input: SaleInput): Promise<string> {
  if (!input.lines.length) throw new Error("Kam az kam ek item add karein");
  if (input.lines.some((l) => !(l.qty > 0))) throw new Error("Qty 0 se zyada honi chahiye");
  const db = await getDb();
  const id = crypto.randomUUID();
  const number = await nextLocalNumber();
  const now = new Date().toISOString();
  const totals = computeTotals(input.lines, input.discount ?? 0);
  const dto = {
    kind: "invoice",
    date: now,
    number,
    customerId: input.customerId,
    discount: input.discount || undefined,
    receiverName: input.receiverName || undefined,
    cashGiven: input.cashGiven || undefined,
    items: input.lines.map((l) => ({ productId: l.productId, qty: l.qty, rate: l.rate, discount: l.discount || undefined, taxRate: l.taxRate || undefined })),
  };
  const local = { id, number, date: now, customerName: input.customerName, lines: input.lines, ...totals, status: "Queued", synced: false, syncError: null };
  if (STANDALONE) {
    // no server: post stock + customer ledger locally, in one transaction
    const doc = { ...local, status: "Posted", synced: true };
    await tx(async () => {
      await db.execute(`INSERT INTO records (entity,id,data,updated_at,deleted_at,dirty) VALUES ('sales_docs',$1,$2,$3,NULL,0)`, [id, JSON.stringify(doc), now]);
      for (const l of input.lines) await addStockMove({ productId: l.productId, qty: -l.qty, ref: id, kind: "sale", date: now });
      await addPartyTxn({ partyType: "customer", partyId: input.customerId, amount: totals.total, ref: id, kind: "sale", date: now });
      const paid = Math.min(input.cashGiven ?? 0, totals.total);
      if (paid > 0) await addPartyTxn({ partyType: "customer", partyId: input.customerId, amount: -paid, ref: id, kind: "receipt", date: now });
    });
    return id;
  }
  await db.execute(
    `INSERT INTO records (entity,id,data,updated_at,deleted_at,dirty) VALUES ('sales_docs',$1,$2,$3,NULL,1)`,
    [id, JSON.stringify(local), now],
  );
  await enqueue("sales_docs", id, "upsert", dto, now);
  return id;
}

export async function listSales() {
  return (await listRecords<any>("sales_docs")).sort((a, b) => String(b.date).localeCompare(String(a.date)));
}
