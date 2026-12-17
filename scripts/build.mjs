// Usage: node scripts/build.mjs <erp-only|hrm-only|erp-hrm> [account|standalone]
//  account    = online account client (normal login; also usable offline after first login)
//  standalone = license-gated client (VITE_REQUIRE_LICENSE=true), own update feed
// Needs TAURI_SIGNING_PRIVATE_KEY (+ _PASSWORD) in env. Output: release/<feed>/{installer, .sig, latest.json}
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const [app, profile = "account"] = process.argv.slice(2);
if (!["erp-only", "hrm-only", "erp-hrm"].includes(app) || !["account", "standalone"].includes(profile)) {
  console.error("usage: node scripts/build.mjs <erp-only|hrm-only|erp-hrm> [account|standalone]");
  process.exit(1);
}
if (!process.env.TAURI_SIGNING_PRIVATE_KEY) { console.error("TAURI_SIGNING_PRIVATE_KEY not set"); process.exit(1); }

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tauriDir = path.join(root, "apps", app, "src-tauri");
const conf = JSON.parse(fs.readFileSync(path.join(tauriDir, "tauri.conf.json"), "utf8"));
const feed = profile === "standalone" ? `${app}-standalone` : app;
const base = `https://app.ikeeperp.com/desktop/${feed}`;

// per-build override: NSIS options + this profile's update feed (standalone clients must never get an account build)
const override = JSON.parse(fs.readFileSync(path.join(root, "scripts", "nsis.json"), "utf8"));
override.plugins = { updater: { endpoints: [`${base}/latest.json`] } };
const tmp = path.join(root, "scripts", `.build-${feed}.json`);
fs.writeFileSync(tmp, JSON.stringify(override));

const r = spawnSync(`pnpm --filter ${app} tauri build --config "${tmp}"`, {
  cwd: root, stdio: "inherit", shell: true,
  env: { ...process.env, VITE_REQUIRE_LICENSE: profile === "standalone" ? "true" : "false" },
});
fs.rmSync(tmp, { force: true });
if (r.status !== 0) process.exit(r.status ?? 1);

const nsis = path.join(tauriDir, "target", "release", "bundle", "nsis");
const exe = fs.readdirSync(nsis).find((f) => f.includes(`_${conf.version}_`) && f.endsWith("-setup.exe"));
if (!exe) throw new Error(`installer ${conf.version} not found in ${nsis}`);
const out = path.join(root, "release", feed);
fs.mkdirSync(out, { recursive: true });
fs.copyFileSync(path.join(nsis, exe), path.join(out, exe));
fs.copyFileSync(path.join(nsis, exe + ".sig"), path.join(out, exe + ".sig"));
fs.writeFileSync(path.join(out, "latest.json"), JSON.stringify({
  version: conf.version,
  notes: process.argv[4] ?? "",
  pub_date: new Date().toISOString(),
  platforms: { "windows-x86_64": {
    signature: fs.readFileSync(path.join(nsis, exe + ".sig"), "utf8").trim(),
    url: `${base}/${encodeURIComponent(exe)}`,
  } },
}, null, 2));
console.log(`\nReady: release/${feed}/  -> upload to ${base}/`);
