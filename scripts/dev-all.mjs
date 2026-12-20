import { spawn, spawnSync } from "node:child_process";

const isWin = process.platform === "win32";
const npmCmd = isWin ? "npm.cmd" : "npm";
const pyExe = isWin ? ".venv\\Scripts\\python.exe" : ".venv/bin/python";

console.log("[dev:all] Starting Docker PostgreSQL & Redis...");
const dbRes = spawnSync("docker", ["compose", "up", "-d"], { stdio: "inherit" });
if (dbRes.status !== 0) {
  console.error("[dev:all] Failed to start Docker containers. Is Docker Desktop running?");
  process.exit(dbRes.status ?? 1);
}

console.log("[dev:all] Running database migrations...");
const migRes = spawnSync(pyExe, ["-m", "alembic", "upgrade", "head"], {
  cwd: "backend",
  stdio: "inherit",
});
if (migRes.status !== 0) {
  console.error("[dev:all] Migration failed.");
  process.exit(migRes.status ?? 1);
}

const children = [
  spawn(pyExe, ["-m", "uvicorn", "app.main:app", "--reload", "--port", "8000"], {
    cwd: "backend",
    stdio: "inherit",
  }),
  spawn(pyExe, ["-m", "arq", "app.jobs.worker.WorkerSettings"], {
    cwd: "backend",
    stdio: "inherit",
  }),
  spawn(npmCmd, ["run", "dev"], { stdio: "inherit", shell: isWin }),
];

let shuttingDown = false;
function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.pid) continue;
    if (isWin) {
      spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } else if (!child.killed) {
      child.kill("SIGINT");
    }
  }
  process.exit(code);
}

for (const child of children) {
  child.on("exit", (code) => {
    if (!shuttingDown) {
      console.error(`[dev:all] A service exited with code ${code ?? 0}. Stopping all...`);
      shutdown(code ?? 1);
    }
  });
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));
