import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const BACKUPS_DIR = path.join(ROOT, "backups");
const CONTAINER = process.env.PG_CONTAINER || "hypermart-postgres";
const PG_USER = process.env.PG_USER || "hypermart";

function timestamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function runBackup(dbName) {
  if (!dbName || !/^[a-zA-Z0-9_]+$/.test(dbName)) {
    console.error("Usage: npm run db:backup -- <db_name>");
    process.exit(1);
  }
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  const outFile = path.join(BACKUPS_DIR, `${dbName}_${timestamp()}.sql`);
  const res = spawnSync(
    "docker",
    ["exec", CONTAINER, "pg_dump", "-U", PG_USER, "-d", dbName, "--clean", "--if-exists"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  if (res.status !== 0) {
    console.error(res.stderr || "pg_dump failed");
    process.exit(res.status ?? 1);
  }
  fs.writeFileSync(outFile, res.stdout, "utf8");
  console.log(`Backup written: ${outFile}`);
}

function runRestore(dumpFile, targetDb, force) {
  if (!dumpFile || !targetDb || !/^[a-zA-Z0-9_]+$/.test(targetDb)) {
    console.error("Usage: npm run db:restore -- <dump_file> <target_db> [--force]");
    process.exit(1);
  }
  if (targetDb === "hypermart" && !force) {
    console.error("Refusing to restore into dev DB 'hypermart' without --force.");
    process.exit(1);
  }
  const absDump = path.isAbsolute(dumpFile) ? dumpFile : path.join(ROOT, dumpFile);
  if (!fs.existsSync(absDump)) {
    console.error(`Dump file not found: ${absDump}`);
    process.exit(1);
  }

  // Ensure target database exists
  execFileSync(
    "docker",
    [
      "exec",
      CONTAINER,
      "psql",
      "-U",
      PG_USER,
      "-d",
      "postgres",
      "-tc",
      `SELECT 1 FROM pg_database WHERE datname = '${targetDb}'`,
    ],
    { stdio: "pipe" }
  );
  const check = spawnSync(
    "docker",
    [
      "exec",
      CONTAINER,
      "psql",
      "-U",
      PG_USER,
      "-d",
      "postgres",
      "-tAc",
      `SELECT 1 FROM pg_database WHERE datname = '${targetDb}'`,
    ],
    { encoding: "utf8" }
  );
  if (check.stdout.trim() !== "1") {
    execFileSync(
      "docker",
      ["exec", CONTAINER, "psql", "-U", PG_USER, "-d", "postgres", "-c", `CREATE DATABASE "${targetDb}";`],
      { stdio: "inherit" }
    );
  }

  const sql = fs.readFileSync(absDump, "utf8");
  const res = spawnSync(
    "docker",
    ["exec", "-i", CONTAINER, "psql", "-U", PG_USER, "-v", "ON_ERROR_STOP=1", "-d", targetDb],
    { input: sql, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  if (res.status !== 0) {
    console.error(res.stderr || "psql restore failed");
    process.exit(res.status ?? 1);
  }
  console.log(`Restored ${absDump} into ${targetDb}`);
}

const args = process.argv.slice(2);
if (args[0] === "--restore") {
  const force = args.includes("--force");
  const positional = args.slice(1).filter((a) => a !== "--force");
  runRestore(positional[0], positional[1], force);
} else {
  runBackup(args[0]);
}
