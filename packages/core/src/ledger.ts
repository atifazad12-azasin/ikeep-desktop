import { getDb } from "./db";

// Standalone books (no server): simple stock ledger + party ledger, both append-only.
//  stock_moves: qty > 0 = stock in (purchase/opening), qty < 0 = stock out (sale)
//  party_txns : customer amount > 0 = they owe us (sale), < 0 = they paid;
//               supplier amount > 0 = we owe them (purchase), < 0 = we paid
export type PartyType = "customer" | "supplier";

/** Run several writes as one unit (single shared connection, so BEGIN/COMMIT is safe). */
export async function tx<T>(fn: () => Promise<T>): Promise<T> {
  const db = await getDb();
  await db.execute("BEGIN IMMEDIATE");
  try {
    const r = await fn();
    await db.execute("COMMIT");
    return r;
  } catch (e) {
    await db.execute("ROLLBACK").catch(() => {});
    throw e;
  }
}

export async function addStockMove(m: { productId: string; qty: number; ref: string; kind: string; date?: string }) {
  const db = await getDb();
  await db.execute(`INSERT INTO stock_moves (id,date,product_id,qty,ref,kind) VALUES ($1,$2,$3,$4,$5,$6)`,
    [crypto.randomUUID(), m.date ?? new Date().toISOString(), m.productId, m.qty, m.ref, m.kind]);
}

export async function addPartyTxn(t: { partyType: PartyType; partyId: string; amount: number; ref: string; kind: string; date?: string }) {
  const db = await getDb();
  await db.execute(`INSERT INTO party_txns (id,date,party_type,party_id,amount,ref,kind) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [crypto.randomUUID(), t.date ?? new Date().toISOString(), t.partyType, t.partyId, t.amount, t.ref, t.kind]);
}

export async function localStock(): Promise<{ at: string | null; map: Record<string, number> }> {
  const db = await getDb();
  const r = await db.select<{ product_id: string; q: number }[]>(`SELECT product_id, SUM(qty) q FROM stock_moves GROUP BY product_id`);
  return { at: new Date().toISOString(), map: Object.fromEntries(r.map((x) => [x.product_id, x.q])) };
}

export async function partyBalances(type: PartyType): Promise<Record<string, number>> {
  const db = await getDb();
  const r = await db.select<{ party_id: string; a: number }[]>(
    `SELECT party_id, SUM(amount) a FROM party_txns WHERE party_type=$1 GROUP BY party_id`, [type]);
  return Object.fromEntries(r.map((x) => [x.party_id, x.a]));
}
