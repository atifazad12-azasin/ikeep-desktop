// Builds everything the standalone desktop app needs (run once, needs internet):
//   node scripts/prepare-runtime.mjs [--only=frontend|backend|node|pg]
//   dist/                      <- web app build (talks to http://127.0.0.1:38500/api) + launcher.html
//   src-tauri/runtime/backend  <- compiled NestJS backend + production node_modules + prisma CLI/schema/migrations
//   src-tauri/runtime/node     <- portable Node.js
//   src-tauri/runtime/pg       <- portable PostgreSQL (bin, lib, share)
// --arch=x86: 32-bit runtime (Windows 10 32-bit) in src-tauri/runtime32; default 64-bit src-tauri/runtime
// Overrides: IKEEP_ERP_DIR, NODE_VERSION, PG_ZIP_URL, PG_ZIP (path to an already downloaded EDB binaries zip)
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { patchBackend } from "./patch-backend.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(here, "..");
const erp = process.env.IKEEP_ERP_DIR || path.resolve(appDir, "..", "..", "..", "ikeep-erp");
const FE = path.join(erp, "ikeep-frontend");
const BE = path.join(erp, "ikeep-backend");
const X86 = process.argv.includes("--arch=x86");
const ARCH = X86 ? "x86" : "x64";
const RT = path.join(appDir, "src-tauri", X86 ? "runtime32" : "runtime");
const DIST = path.join(appDir, "dist");
const CACHE = path.join(appDir, ".cache");
const API_BASE = "http://127.0.0.1:38500/api";
// Test: web app ko staging API par point karne ke liye  set FRONT_API_URL=https://staging-api.ikeeperp.com/api  (default = local)
const FRONT_API_BASE = process.env.FRONT_API_URL || API_BASE;
const NODE_VERSION = process.env.NODE_VERSION || "22.12.0";
// PostgreSQL 10.23 is the last version with official 32-bit Windows binaries.
const PG_URL = process.env.PG_ZIP_URL || (X86
  ? "https://sbp.enterprisedb.com/getfile.jsp?fileid=1258256"
  : "https://get.enterprisedb.com/postgresql/postgresql-16.4-1-windows-x64-binaries.zip");
const only = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7);
const want = (n) => !only || only === n;

const log = (m) => console.log(`\n=== ${m}`);
function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32", ...opts });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed (${r.status})`);
}
const rm = (p) => fs.rmSync(p, { recursive: true, force: true });
const cp = (a, b) => fs.cpSync(a, b, { recursive: true });

async function download(url, dest) {
  if (fs.existsSync(dest)) return dest;
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  console.log(`download ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed ${res.status}: ${url}`);
  const total = Number(res.headers.get("content-length") || 0);
  let got = 0, last = 0;
  const body = Readable.fromWeb(res.body);
  body.on("data", (c) => {
    got += c.length;
    if (total && got - last > total / 10) { last = got; console.log(`  ${Math.round((got / total) * 100)}%`); }
  });
  await pipeline(body, fs.createWriteStream(dest + ".part"));
  fs.renameSync(dest + ".part", dest);
  return dest;
}
const unzip = (zip, to) => { fs.mkdirSync(to, { recursive: true }); run("tar", ["-xf", zip, "-C", to]); };

// 32-bit: no native modules. Prisma without Rust engine + bcryptjs; migrations run through x86/migrate.js.
function prepareBackend32(stage) {
  const pkgFile = path.join(stage, "package.json");
  const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"));
  Object.assign(pkg.dependencies, {
    "@prisma/client": "6.16.0",
    "@prisma/adapter-pg": "6.16.0",
    prisma: "6.16.0",
    pg: "^8.13.0",
    bcrypt: "npm:bcryptjs@2.4.3",
  });
  delete pkg.devDependencies; // warna lock/devDependencies wala Prisma 5 CLI install ho jata hai
  fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2));

  const schemaFile = path.join(stage, "prisma", "schema.prisma");
  const schema = fs.readFileSync(schemaFile, "utf8");
  const patched = schema.replace(/provider\s*=\s*"prisma-client-js"/, '$&\n  engineType = "client"');
  if (patched === schema) throw new Error("schema.prisma: prisma-client-js generator nahi mila");
  fs.writeFileSync(schemaFile, patched);

  run("npm", ["install", "--omit=dev"], { cwd: stage });
  run("node", [path.join(stage, "node_modules", "prisma", "build", "index.js"), "generate"], { cwd: stage });
  // CLI and its 64-bit engines are only needed for `generate`
  rm(path.join(stage, "node_modules", "prisma"));
  rm(path.join(stage, "node_modules", "@prisma", "engines"));

  const extra = path.join(appDir, "x86");
  fs.copyFileSync(path.join(extra, "migrate.js"), path.join(stage, "migrate.js"));
  fs.copyFileSync(path.join(extra, "ia32-shim.js"), path.join(stage, "dist", "ia32-shim.js"));
  const main = path.join(stage, "dist", "main.js");
  const code = fs.readFileSync(main, "utf8").replace(/^"use strict";\r?\n/, "");
  fs.writeFileSync(main, '"use strict";\nrequire("./ia32-shim");\n' + code);
}

if (!fs.existsSync(FE) || !fs.existsSync(BE)) throw new Error(`ikeep-erp folder nahi mila: ${erp} (IKEEP_ERP_DIR set karein)`);

if (want("frontend")) {
  log("Web app build (frontend)");
  if (!fs.existsSync(path.join(FE, "node_modules"))) run("npm", ["install"], { cwd: FE });
  run("npx", ["vite", "build"], { cwd: FE, env: { ...process.env, VITE_API_URL: FRONT_API_BASE } });
  rm(DIST);
  cp(path.join(FE, "dist"), DIST);
  fs.copyFileSync(path.join(appDir, "launcher", "launcher.html"), path.join(DIST, "launcher.html"));
  // Offline fonts: drop Google Fonts links, use bundled files (launcher/fonts + launcher/fonts.css)
  cp(path.join(appDir, "launcher", "fonts"), path.join(DIST, "fonts"));
  fs.copyFileSync(path.join(appDir, "launcher", "fonts.css"), path.join(DIST, "fonts.css"));
  const ix = path.join(DIST, "index.html");
  const html = fs.readFileSync(ix, "utf8")
    .replace(/<link[^>]*fonts\.(googleapis|gstatic)\.com[^>]*>\s*/g, "")
    .replace("</title>", '</title>\n    <link rel="stylesheet" href="/fonts.css" />');
  fs.writeFileSync(ix, html);
}

if (want("backend")) {
  log("Backend build");
  if (!fs.existsSync(path.join(BE, "node_modules"))) run("npm", ["ci"], { cwd: BE });
  run("npx", ["prisma", "generate"], { cwd: BE });
  run("npx", ["nest", "build"], { cwd: BE });
  const stage = path.join(RT, "backend");
  rm(stage);
  fs.mkdirSync(stage, { recursive: true });
  cp(path.join(BE, "dist"), path.join(stage, "dist"));
  patchBackend(path.join(stage, "dist")); // desktop-only fixes on the compiled copy (ERP source stays untouched)
  cp(path.join(BE, "prisma"), path.join(stage, "prisma"));
  for (const f of ["package.json", "package-lock.json"]) fs.copyFileSync(path.join(BE, f), path.join(stage, f));
  log("Backend production dependencies");
  if (X86) prepareBackend32(stage);
  else {
  run("npm", ["ci", "--omit=dev"], { cwd: stage });
  const prismaVer = JSON.parse(fs.readFileSync(path.join(stage, "node_modules", "@prisma", "client", "package.json"), "utf8")).version;
  run("npm", ["install", "--no-save", `prisma@${prismaVer}`], { cwd: stage }); // CLI needed for `migrate deploy` at first run
  run("node", [path.join(stage, "node_modules", "prisma", "build", "index.js"), "generate"], { cwd: stage });
  }
}

if (want("node")) {
  log("Portable Node.js");
  const exe = path.join(RT, "node", "node.exe");
  if (!fs.existsSync(exe)) {
    const zip = await download(`https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-win-${ARCH}.zip`, path.join(CACHE, `node-${NODE_VERSION}-${ARCH}.zip`));
    const tmp = path.join(CACHE, "node-extract");
    rm(tmp);
    unzip(zip, tmp);
    fs.mkdirSync(path.dirname(exe), { recursive: true });
    fs.copyFileSync(path.join(tmp, `node-v${NODE_VERSION}-win-${ARCH}`, "node.exe"), exe);
    rm(tmp);
  } else console.log("already there");
}

if (want("pg")) {
  log("Portable PostgreSQL");
  const pgDir = path.join(RT, "pg");
  if (!fs.existsSync(path.join(pgDir, "bin", "pg_ctl.exe"))) {
    const zip = process.env.PG_ZIP || (await download(PG_URL, path.join(CACHE, X86 ? "postgresql-x86.zip" : "postgresql.zip")));
    const tmp = path.join(CACHE, "pg-extract");
    rm(tmp);
    unzip(zip, tmp);
    const root = path.join(tmp, "pgsql");
    rm(pgDir);
    fs.mkdirSync(pgDir, { recursive: true });
    for (const d of ["bin", "lib", "share"]) cp(path.join(root, d), path.join(pgDir, d)); // skip pgAdmin, docs, headers, symbols
    rm(tmp);
  } else console.log("already there");
  if (X86) {
    // PostgreSQL 10 needs the Visual C++ 2013 (32-bit) runtime; ship it next to the exe files.
    for (const dll of ["msvcr120.dll", "msvcp120.dll"]) {
      const to = path.join(pgDir, "bin", dll);
      const from = path.join(process.env.WINDIR || "C:\\Windows", "SysWOW64", dll);
      if (fs.existsSync(to)) continue;
      if (!fs.existsSync(from)) throw new Error(`${dll} nahi mili. "Visual C++ 2013 Redistributable (x86)" install karke dobara chalayen.`);
      fs.copyFileSync(from, to);
    }
  }
}

console.log("\nReady. Ab chalayen:  pnpm dev:local   (ya installer:  pnpm build:local)");
