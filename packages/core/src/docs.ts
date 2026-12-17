import { getDb } from "./db";
import { enqueue, getDeviceId, listRecords } from "./sync";
import { STANDALONE } from "./mode";
import { addPartyTxn, addStockMove, tx } from "./ledger";

// Offline purchases + receipts/payments. The desktop only QUEUES the document; the server
// posts stock/ledger and assigns the final number (local number is a temporary label).

async function localLabel(prefix: string, seqKey: string): Promise<string> {
  const db = await getDb();
  const dev = (await getDeviceId()).replace(/-/g, "").slice(0, 4).toUpperCase();
  const r = await db.select<{ value: string }[]>(`SELECT value FROM meta WHERE key=$1`, [seqKey]);
  const n = (r.length ? parseInt(r[0].value, 10) : 0) + 1;
  await db.execute(`INSERT INTO meta (key,value) VALUES ($1,$2) ON CONFLICT(key) DO UPDATE SET value=$2`, [seqKey, String(n)]);
  return `${prefix}-${dev}-${String(n).padStart(4, "0")}`;
}

async function store(entity: string, local: Record<string, any>) {
  const db = await getDb();
  await db.execute(`INSERT INTO records (entity,id,data,updated_at,deleted_at,dirty) VALUES ($1,$2,$3,$4,NULL,0)`,
    [entity, local.id, JSON.stringify(local), new Date().toISOString()]);
}

async function queue(entity: string, local: Record<string, any>, dto: unknown) {
  const db = await getDb();
  const now = new Date().toISOString();
  await db.execute(`INSERT INTO records (entity,id,data,updated_at,deleted_at,dirty) VALUES ($1,$2,$3,$4,NULL,1)`,
    [entity, local.id, JSON.stringify(local), now]);
  await enqueue(entity, local.id, "upsert", dto, now);
}

export interface PurchaseLine { productId: string; name: string; qty: number; rate: number }
export interface PurchaseInput { supplierId: string; supplierName: string; lines: PurchaseLine[] }

export async function createPurchase(input: PurchaseInput): Promise<string> {
  if (!input.lines.length) throw new Error("Kam az kam ek item add karein");
  if (input.lines.some((l) => !(l.qty > 0) || !(l.rate >= 0))) throw new Error("Qty/rate durust nahi");
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const total = input.lines.reduce((s, l) => s + l.qty * l.rate, 0);
  const number = await localLabel("PB", "purchase_seq");
  const dto = { kind: "bill", date: now, supplierId: input.supplierId,
    items: input.lines.map((l) => ({ productId: l.productId, qty: l.qty, rate: l.rate })) };
  if (STANDALONE) {
    await tx(async () => {
      await store("purchase_docs", { id, number, date: now, supplierName: input.supplierName, lines: input.lines, total, status: "Posted", synced: true, syncError: null });
      for (const l of input.lines) await addStockMove({ productId: l.productId, qty: l.qty, ref: id, kind: "purchase", date: now });
      await addPartyTxn({ partyType: "supplier", partyId: input.supplierId, amount: total, ref: id, kind: "purchase", date: now });
    });
    return id;
  }
  await queue("purchase_docs", { id, number, date: now, supplierName: input.supplierName, lines: input.lines, total, status: "Queued", synced: false, syncError: null }, dto);
  return id;
}

export const listPurchases = async () =>
  (await listRecords<any>("purchase_docs")).sort((a, b) => String(b.date).localeCompare(String(a.date)));

export interface PaymentInput { direction: "in" | "out"; partyId: string; partyName: string; amount: number; mode: "Cash" | "Bank" | "Online"; note?: string }

/** direction 'in' = receipt from customer, 'out' = payment to supplier. Cheques are online-only. */
export async function createPayment(input: PaymentInput): Promise<string> {
  if (!(input.amount > 0)) throw new Error("Amount 0 se zyada hona chahiye");
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const entity = input.direction === "in" ? "receipts" : "supplier_payments";
  const number = await localLabel(input.direction === "in" ? "RC" : "PV", `${entity}_seq`);
  const dto = { date: now, mode: input.mode, amount: input.amount, note: input.note || undefined,
    ...(input.direction === "in" ? { customerId: input.partyId } : { supplierId: input.partyId }) };
  if (STANDALONE) {
    await tx(async () => {
      await store(entity, { id, number, date: now, partyName: input.partyName, amount: input.amount, mode: input.mode, direction: input.direction, status: "Posted", synced: true, syncError: null });
      await addPartyTxn({ partyType: input.direction === "in" ? "customer" : "supplier", partyId: input.partyId, amount: -input.amount, ref: id, kind: input.direction === "in" ? "receipt" : "payment", date: now });
    });
    return id;
  }
  await queue(entity, { id, number, date: now, partyName: input.partyName, amount: input.amount, mode: input.mode, direction: input.direction, status: "Queued", synced: false, syncError: null }, dto);
  return id;
}

export async function listPayments() {
  const all = [...(await listRecords<any>("receipts")), ...(await listRecords<any>("supplier_payments"))];
  return all.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}
