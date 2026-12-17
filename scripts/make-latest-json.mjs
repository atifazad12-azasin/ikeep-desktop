// Usage (after `pnpm build:<app>` with TAURI_SIGNING_PRIVATE_KEY set):  node scripts/make-latest-json.mjs erp-only [notes]
// Writes latest.json next to the NSIS installer. Upload BOTH files to https://app.ikeeperp.com/desktop/<app>/
import fs from "node:fs";
import path from "node:path";

const app = process.argv[2];
if (!app) throw new Error("app name required: erp-only | hrm-only | erp-hrm");
const root = path.join("apps", app, "src-tauri");
const version = JSON.parse(fs.readFileSync(path.join(root, "tauri.conf.json"), "utf8")).version;
const dir = path.join(root, "target", "release", "bundle", "nsis");
const exe = fs.readdirSync(dir).find((f) => f.includes(`_${version}_`) && f.endsWith("-setup.exe"));
if (!exe) throw new Error(`installer for ${version} not found in ${dir}`);
const signature = fs.readFileSync(path.join(dir, exe + ".sig"), "utf8").trim();
const manifest = {
  version,
  notes: process.argv[3] ?? "",
  pub_date: new Date().toISOString(),
  platforms: { "windows-x86_64": { signature, url: `https://app.ikeeperp.com/desktop/${app}/${encodeURIComponent(exe)}` } },
};
fs.writeFileSync(path.join(dir, "latest.json"), JSON.stringify(manifest, null, 2));
console.log(`wrote ${path.join(dir, "latest.json")}`);
