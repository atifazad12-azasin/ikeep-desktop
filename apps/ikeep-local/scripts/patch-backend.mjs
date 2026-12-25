// Desktop-only fixes applied to the COMPILED backend (ikeep-erp source is never edited).
//   node scripts/patch-backend.mjs        -> patches src-tauri/runtime/backend/dist in place (safe to re-run)
// prepare-runtime.mjs calls patchBackend() automatically after copying the backend build.
//
// Fix 1 - cloud->local sync: sales invoices that were already Approved on the cloud were rejected locally with
//   "Cannot invoice ... only X in stock" because production/GRN/adjustment stock is not synced. For documents
//   marked syncApproved (and a user who may approve) the stock check is skipped.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

function patchFile(file, edits) {
  let s = fs.readFileSync(file, "utf8");
  if (s.includes("skipStockCheck") || s.includes("skipStock =")) { console.log(`already patched: ${path.basename(file)}`); return; }
  for (const [from, to, count] of edits) {
    const n = s.split(from).length - 1;
    if (n !== count) throw new Error(`${path.basename(file)}: expected ${count} match(es), found ${n} for: ${from}`);
    s = s.split(from).join(to);
  }
  fs.writeFileSync(file, s);
  console.log(`patched: ${path.basename(file)}`);
}

// Fix 2 - LAN mode: listen only on this computer unless sharing is switched on (IKEEP_HOST set by the desktop app).
function patchListen(distDir) {
  const file = path.join(distDir, "main.js");
  let s = fs.readFileSync(file, "utf8");
  if (s.includes("IKEEP_HOST")) return;
  const from = "await app.listen(port);";
  if (!s.includes(from)) throw new Error("main.js: app.listen nahi mila");
  fs.writeFileSync(file, s.replace(from, "await app.listen(port, process.env.IKEEP_HOST || '127.0.0.1');"));
  console.log("patched: main.js");
}

export function patchBackend(distDir) {
  patchListen(distDir);
  patchFile(path.join(distDir, "sales", "sales.service.js"), [
    ["async create(companyId, dto, user, clientId) {", "async create(companyId, dto, user, clientId, skipStockCheck = false) {", 1],
    ["if (dto.kind === 'invoice') {", "if (dto.kind === 'invoice' && !skipStockCheck) {", 1],
    ["async approve(companyId, id, user) {", "async approve(companyId, id, user, skipStockCheck = false) {", 1],
    ["if (doc.kind === 'invoice') {", "if (doc.kind === 'invoice' && !skipStockCheck) {", 1],
  ]);
  patchFile(path.join(distDir, "sync", "sync.service.js"), [
    [
      "const doc = await this.sales.create(companyId, dto, user, op.entity_id);",
      "const skipStock = !!dto.syncApproved && this.can(user, 'sales', 'approve');\n        const doc = await this.sales.create(companyId, dto, user, op.entity_id, skipStock);",
      1,
    ],
    ["(id) => this.sales.approve(companyId, id, user)", "(id) => this.sales.approve(companyId, id, user, skipStock)", 2],
  ]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const here = path.dirname(fileURLToPath(import.meta.url));
  patchBackend(path.resolve(here, "..", "src-tauri", "runtime", "backend", "dist"));
}
