// Usage: node scripts/set-version.mjs 0.1.0   (sets version in all 3 tauri.conf.json)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const v = process.argv[2];
if (!/^\d+\.\d+\.\d+$/.test(v ?? "")) { console.error("usage: node scripts/set-version.mjs 1.2.3"); process.exit(1); }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
for (const app of ["erp-only", "hrm-only", "erp-hrm"]) {
  const p = path.join(root, "apps", app, "src-tauri", "tauri.conf.json");
  const c = JSON.parse(fs.readFileSync(p, "utf8"));
  c.version = v;
  fs.writeFileSync(p, JSON.stringify(c, null, 2));
  console.log(`${app} -> ${v}`);
}
