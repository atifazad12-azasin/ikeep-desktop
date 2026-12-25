// 32-bit build only: `prisma migrate deploy` ki jagah. Har nayi migration.sql ek dafa chalti hai.
const fs = require("node:fs");
const path = require("node:path");
const { Client } = require("pg");

(async () => {
  const dir = path.join(__dirname, "prisma", "migrations");
  const db = new Client({ connectionString: process.env.DATABASE_URL });
  await db.connect();
  try {
    await db.query("CREATE TABLE IF NOT EXISTS _ikeep_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await db.query("SELECT name FROM _ikeep_migrations")).rows.map((r) => r.name));
    for (const name of fs.readdirSync(dir).sort()) {
      const file = path.join(dir, name, "migration.sql");
      if (done.has(name) || !fs.existsSync(file)) continue;
      try {
        await db.query("BEGIN");
        await db.query(fs.readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
        await db.query("INSERT INTO _ikeep_migrations (name) VALUES ($1)", [name]);
        await db.query("COMMIT");
      } catch (e) {
        await db.query("ROLLBACK");
        throw new Error(`${name}: ${e.message}`);
      }
    }
  } finally {
    await db.end();
  }
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
