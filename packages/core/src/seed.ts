import { listRecords, saveRecord } from "./sync";

/** First run of a standalone install: the POS needs a walk-in customer. */
export async function seedStandalone(): Promise<void> {
  if ((await listRecords("customers")).length === 0) await saveRecord("customers", { name: "Walk-in Customer" });
}
