// Usage: node scripts/build-local.mjs [version] [notes]
// Builds the signed iKeep ERP (ikeep-local) NSIS installer + latest.json into release/ikeep-local/.
// One-time setup (see RELEASE notes in chat):
//   pnpm --filter ikeep-local tauri signer generate -w %USERPROFILE%\.tauri\ikeep.key   (keep key + password safe!)
//   $env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content $env:USERPROFILE\.tauri\ikeep.key -Raw)
//   $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<password>"
//   pnpm prepare:local        (bundled runtime + frontend must be built; frontend must point to the LOCAL api)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const tauriDir = path.join(root, "apps", "ikeep-local", "src-tauri");
const confPath = path.join(tauriDir, "tauri.conf.json");
const base = "https://app.ikeeperp.com/desktop/ikeep-local";
const fail = (m) => { console.error("ERROR: " + m); process.exit(1); };

if (!process.env.TAURI_SIGNING_PRIVATE_KEY) fail("TAURI_SIGNING_PRIVATE_KEY env set nahi hai");
if (process.env.FRONT_API_URL) fail("FRONT_API_URL set hai - frontend staging/cloud API se bandha hoga. Remove-Item Env:FRONT_API_URL; pnpm prepare:local -- --only=frontend, phir dobara build karein");
if (fs.readFileSync(path.join(tauriDir, "src", "stack.rs"), "utf8").includes("REPLACE_WITH_LICENSE_PUBKEY_B64")) fail("stack.rs mein LICENSE_PUBKEY_B64 abhi placeholder hai");
// Both installers by default; `--only=x64` or `--only=x86` for one.
const args = process.argv.slice(2);
const only = (args.find((a) => a.startsWith("--only=")) || "").slice(7);
const ARCHES = {
  x64: { runtime: "runtime", target: null, platform: "windows-x86_64", prepare: "pnpm prepare:local" },
  x86: { runtime: "runtime32", target: "i686-pc-windows-msvc", platform: "windows-i686", prepare: "pnpm prepare:local --arch=x86" },
};
const selected = only ? [only] : ["x64", "x86"];
for (const arch of selected) {
  const a = ARCHES[arch] || fail(`--only=x64 ya --only=x86 likhein, "${arch}" nahi`);
  for (const f of ["pg/bin/pg_ctl.exe", "node/node.exe", "backend/dist/main.js"]) {
    if (!fs.existsSync(path.join(tauriDir, a.runtime, ...f.split("/")))) fail(`${a.runtime}/${f} nahi mila - pehle ${a.prepare}`);
  }
}
const pubFile = path.join(os.homedir(), ".tauri", "ikeep.key.pub");
const pubkey = (process.env.TAURI_UPDATER_PUBKEY || (fs.existsSync(pubFile) ? fs.readFileSync(pubFile, "utf8") : "")).trim();
if (!pubkey) fail(`updater public key nahi mili (${pubFile} ya env TAURI_UPDATER_PUBKEY)`);

const [versionArg, notes = ""] = args.filter((a) => !a.startsWith("--"));
const conf = JSON.parse(fs.readFileSync(confPath, "utf8"));
const version = versionArg || conf.version;
const out = path.join(root, "release", "ikeep-local");
fs.mkdirSync(out, { recursive: true });

// keep the other architecture's entry when only one is rebuilt for the same version
const latest = path.join(out, "latest.json");
let platforms = {};
try {
  const old = JSON.parse(fs.readFileSync(latest, "utf8"));
  if (old.version === version) platforms = old.platforms;
} catch {}

for (const arch of selected) {
  const a = ARCHES[arch];
  console.log(`\n=== ${arch} installer`);
  const override = {
    version,
    bundle: {
      createUpdaterArtifacts: true,
      targets: ["nsis"],
      ...(arch === "x86" ? { resources: { "runtime32/": "runtime/" } } : {}),
      windows: {
        webviewInstallMode: { type: "embedBootstrapper" },
        nsis: { installMode: "currentUser", displayLanguageSelector: false, languages: ["English"], installerIcon: "icons/icon.ico" },
      },
    },
    plugins: { updater: { pubkey, endpoints: [`${base}/latest.json`], windows: { installMode: "passive" } } },
  };
  const tmp = path.join(root, "scripts", ".build-ikeep-local.json");
  fs.writeFileSync(tmp, JSON.stringify(override));
  const target = a.target ? `--target ${a.target}` : "";
  const r = spawnSync(`pnpm --filter ikeep-local tauri build ${target} --config "${tmp}"`, { cwd: root, stdio: "inherit", shell: true });
  fs.rmSync(tmp, { force: true });
  if (r.status !== 0) process.exit(r.status ?? 1);

  const nsis = path.join(tauriDir, "target", ...(a.target ? [a.target] : []), "release", "bundle", "nsis");
  const exe = fs.readdirSync(nsis).find((f) => f.includes(`_${version}_${arch}`) && f.endsWith("-setup.exe"));
  if (!exe) fail(`installer ${version} (${arch}) nahi mila: ${nsis}`);
  fs.copyFileSync(path.join(nsis, exe), path.join(out, exe));
  fs.copyFileSync(path.join(nsis, exe + ".sig"), path.join(out, exe + ".sig"));
  platforms[a.platform] = { signature: fs.readFileSync(path.join(nsis, exe + ".sig"), "utf8").trim(), url: `${base}/${encodeURIComponent(exe)}` };
  fs.writeFileSync(latest, JSON.stringify({ version, notes, pub_date: new Date().toISOString(), platforms }, null, 2));
}
console.log(`\nReady: release/ikeep-local/ -> upload installers + latest.json to ${base}/`);
