#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const DRY_RUN = args.includes("--dry-run");
const TARGET_REPO_URL = "https://github.com/RhodnetAI/Sukant-works";
const TARGET_DIR = process.env.PUBLISH_TARGET_DIR || "D:/publish/Sukant-works";
const TAG_ARG_IDX = args.indexOf("--tag");
const TAG_NAME = TAG_ARG_IDX >= 0 && args[TAG_ARG_IDX + 1] ? args[TAG_ARG_IDX + 1] : "food-real-complete";

const BINARY_EXTS = new Set([
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".ico", ".woff", ".woff2",
  ".ttf", ".eot", ".otf", ".pdf", ".zip", ".gz", ".mp4", ".mov", ".webm",
]);

function git(cwd, gitArgs) {
  return execFileSync("git", gitArgs, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trimEnd();
}

function getTrackedFiles() {
  return git(ROOT, ["ls-files"]).split(/\r?\n/).filter(Boolean);
}

function buildReferenceCorpus(tracked) {
  const chunks = [];
  for (const rel of tracked) {
    if (rel.startsWith("public/")) continue;
    if (rel === "docs/reports/publish-excluded.md") continue;
    const ext = path.extname(rel).toLowerCase();
    const isCodeOrData =
      rel.startsWith("src/") ||
      rel === "index.html" ||
      rel.startsWith("backend/app/seed/") ||
      rel.startsWith("seed/") ||
      rel.startsWith("scripts/") ||
      [".css", ".json", ".py", ".ts", ".tsx", ".mjs", ".js", ".html"].includes(ext);
    if (!isCodeOrData || BINARY_EXTS.has(ext)) continue;
    const full = path.join(ROOT, rel);
    if (fs.existsSync(full)) {
      chunks.push(fs.readFileSync(full, "utf8"));
    }
  }
  return chunks.join("\n");
}

function classifyExclusion(rel, trackedSet, refCorpus) {
  const norm = rel.replace(/\\/g, "/");
  const base = path.basename(norm);
  const ext = path.extname(norm).toLowerCase();

  // Never include
  if (norm === "DEV_LOGINS.md" || norm.endsWith("/DEV_LOGINS.md")) {
    return "Sensitive dev credentials file (DEV_LOGINS.md)";
  }
  if ((base === ".env" || base.startsWith(".env.")) && !base.endsWith(".example")) {
    return "Environment secret file (.env*)";
  }
  if (ext === ".pem" || ext === ".key") {
    return "Private key / certificate file (*.pem, *.key)";
  }
  if (/^(uploads|storage|backend\/uploads|backend\/storage|node_modules|dist|test-results|playwright-report)\//.test(norm)) {
    return "Build/runtime/upload directory";
  }

  // Explicitly excluded artifacts
  if (ext === ".mp4" || ext === ".mov") {
    return "Video asset (*.mp4, *.mov)";
  }
  if (norm.startsWith("backups/")) {
    return "Database backup directory (backups/)";
  }
  if (ext === ".dump" || ext === ".sql") {
    return "Database dump / SQL artifact (*.dump, *.sql)";
  }
  if (norm.includes(".egg-info/")) {
    return "Python package metadata (*.egg-info/)";
  }
  if (base === "tsconfig.tsbuildinfo") {
    return "TypeScript incremental build cache (tsconfig.tsbuildinfo)";
  }
  if (/^FOOD_GROCERY_.*\.md$/.test(norm)) {
    return "Root legacy audit/implementation report (FOOD_GROCERY_*.md)";
  }
  if (norm.startsWith("scripts/") && ext === ".png") {
    return "Script screenshot/image artifact (scripts/*.png)";
  }

  // Unused images/media in public/
  if (norm.startsWith("public/")) {
    const relFromPublic = norm.slice("public/".length);
    if (norm.includes("_raw.png")) {
      return "Unused raw source image in public/ (*_raw.png)";
    }
    if (norm.includes("/portal_ref/") || norm.startsWith("public/portal_ref/")) {
      return "Unused portal reference image in public/ (portal_ref/)";
    }
    if (ext === ".png") {
      const webpSibling = norm.slice(0, -4) + ".webp";
      if (trackedSet.has(webpSibling) && !refCorpus.includes(base) && !refCorpus.includes(relFromPublic)) {
        return "Unused .png superseded by same-name .webp";
      }
    }
    const used = refCorpus.includes(relFromPublic) || refCorpus.includes(base);
    if (!used) {
      return "Unused image/media in public/ (not referenced in src/, index.html, CSS, scripts, or seed data)";
    }
  }

  return null;
}

function scanSecrets(includedFiles) {
  const findings = [];
  const patterns = [
    { name: "Razorpay live key (rzp_live_)", regex: /rzp_live_[A-Za-z0-9]{10,}/g, allowPlaceholder: true },
    { name: "Razorpay test key (rzp_test_)", regex: /rzp_test_[A-Za-z0-9]{10,}/g, allowPlaceholder: true },
    { name: "Google API key (AIza)", regex: /AIza[0-9A-Za-z_-]{10,}/g, allowPlaceholder: false },
    { name: "AWS access key (AKIA)", regex: /AKIA[0-9A-Z]{12,}/g, allowPlaceholder: false },
    { name: "Private key block", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, allowPlaceholder: false },
    {
      name: "Hardcoded credential/secret assignment",
      regex: /(?:SMTP_PASS|SMTP_PASSWORD|TOTP_SECRET|TOTP_ENCRYPTION_KEY|SESSION_SECRET|OTP_HMAC_SECRET|password|secret)\s*=\s*["']([^"'\r\n]{8,})["']/g,
      allowPlaceholder: true,
    },
  ];

  const isPlaceholder = (val) =>
    /^(dev[-_]|test[-_]|fake[-_]|prod[-_]|example|placeholder|changeme|your[_-]|xxx|1234|secret|pass|<|\$\{)/i.test(val) ||
    /(dev_only|dummy|replace_me|example|placeholder|test)/i.test(val) ||
    /^[a-z0-9]+_[0-9]+$/i.test(val);

  for (const rel of includedFiles) {
    const ext = path.extname(rel).toLowerCase();
    if (BINARY_EXTS.has(ext)) continue;
    const full = path.join(ROOT, rel);
    if (!fs.existsSync(full)) continue;
    const lines = fs.readFileSync(full, "utf8").split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const pat of patterns) {
        pat.regex.lastIndex = 0;
        let m;
        while ((m = pat.regex.exec(line)) !== null) {
          const captured = m[1] || m[0];
          if (pat.allowPlaceholder && (rel.endsWith(".example") || isPlaceholder(captured))) {
            continue;
          }
          if (rel.startsWith("docs/") && pat.name.includes("credential")) continue;
          if (rel.startsWith("backend/tests/") && pat.allowPlaceholder) continue;
          if (rel.startsWith("tests/") && pat.allowPlaceholder) continue;
          findings.push({ file: rel, line: i + 1, pattern: pat.name });
        }
      }
    }
  }
  return findings;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function writeExcludedReport(excluded, includedStats) {
  const reportPath = path.join(ROOT, "docs/reports/publish-excluded.md");
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  const totalExclBytes = excluded.reduce((s, e) => s + e.size, 0);
  const byReason = new Map();
  for (const e of excluded) {
    const cur = byReason.get(e.reason) || { count: 0, size: 0 };
    cur.count += 1;
    cur.size += e.size;
    byReason.set(e.reason, cur);
  }

  const lines = [
    "# Publish Snapshot Exclusion Report",
    "",
    `- **Source HEAD:** \`${git(ROOT, ["rev-parse", "--short", "HEAD"])}\` (\`${TAG_NAME}\`)`,
    `- **Included files:** ${includedStats.count} (${formatBytes(includedStats.totalBytes)})`,
    `- **Excluded tracked files:** ${excluded.length} (${formatBytes(totalExclBytes)})`,
    "",
    "## Summary by Reason",
    "",
    "| Reason | Count | Size |",
    "|---|---:|---:|",
  ];
  for (const [reason, info] of [...byReason.entries()].sort((a, b) => b[1].count - a[1].count)) {
    lines.push(`| ${reason} | ${info.count} | ${formatBytes(info.size)} |`);
  }
  lines.push("", "## Excluded Files", "", "| File | Size | Reason |", "|---|---:|---|");
  for (const e of excluded) {
    lines.push(`| \`${e.file}\` | ${formatBytes(e.size)} | ${e.reason} |`);
  }
  lines.push("");
  fs.writeFileSync(reportPath, lines.join("\n"), "utf8");
}

function main() {
  const tracked = getTrackedFiles();
  const trackedSet = new Set(tracked);
  const refCorpus = buildReferenceCorpus(tracked);

  const included = [];
  const excluded = [];

  for (const rel of tracked) {
    const full = path.join(ROOT, rel);
    const size = fs.existsSync(full) ? fs.statSync(full).size : 0;
    const reason = classifyExclusion(rel, trackedSet, refCorpus);
    if (reason) {
      excluded.push({ file: rel, size, reason });
    } else {
      included.push({ file: rel, size });
    }
  }

  const totalBytes = included.reduce((s, f) => s + f.size, 0);
  const oversized = included.filter((f) => f.size > 50 * 1024 * 1024);
  const top10 = [...included].sort((a, b) => b.size - a.size).slice(0, 10);

  writeExcludedReport(excluded, { count: included.length, totalBytes });

  const secrets = scanSecrets(included.map((f) => f.file));
  console.log(JSON.stringify({
    dryRun: DRY_RUN,
    head: git(ROOT, ["rev-parse", "--short", "HEAD"]),
    includedCount: included.length,
    includedSize: formatBytes(totalBytes),
    excludedCount: excluded.length,
    excludedSize: formatBytes(excluded.reduce((s, e) => s + e.size, 0)),
    oversizedCount: oversized.length,
    top10Largest: top10.map((f) => ({ file: f.file, size: formatBytes(f.size) })),
    secretsFound: secrets,
  }, null, 2));

  if (secrets.length > 0) {
    console.error("ABORTING: Potential real secrets detected.");
    process.exit(2);
  }
  if (oversized.length > 0) {
    console.error("ABORTING: Files > 50 MB detected:", oversized);
    process.exit(3);
  }
  if (DRY_RUN) return;

  // Step 5: Clone/refresh target repo & publish HyperMart/
  if (fs.existsSync(TARGET_DIR)) {
    fs.rmSync(TARGET_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(path.dirname(TARGET_DIR), { recursive: true });
  execFileSync("git", ["clone", "--depth", "1", TARGET_REPO_URL, TARGET_DIR], { stdio: "inherit" });

  const destHyperMart = path.join(TARGET_DIR, "HyperMart");
  if (fs.existsSync(destHyperMart)) {
    fs.rmSync(destHyperMart, { recursive: true, force: true });
  }
  fs.mkdirSync(destHyperMart, { recursive: true });

  for (const item of included) {
    const src = path.join(ROOT, item.file);
    const dst = path.join(destHyperMart, item.file);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
  }

  const shortHead = git(ROOT, ["rev-parse", "--short", "HEAD"]);
  git(TARGET_DIR, ["add", "-A", "HyperMart"]);
  const statusOut = git(TARGET_DIR, ["status", "--short"]);
  if (!statusOut) {
    console.log("No changes to commit in target repo.");
    return;
  }
  const commitMsg = `HyperMart: snapshot ${shortHead} (${TAG_NAME})`;
  execFileSync("git", ["commit", "-m", commitMsg], { cwd: TARGET_DIR, stdio: "inherit" });

  try {
    execFileSync("git", ["push", "origin", "main"], { cwd: TARGET_DIR, stdio: "inherit" });
  } catch {
    execFileSync("git", ["pull", "--rebase", "origin", "main"], { cwd: TARGET_DIR, stdio: "inherit" });
    execFileSync("git", ["push", "origin", "main"], { cwd: TARGET_DIR, stdio: "inherit" });
  }
  const pushedHash = git(TARGET_DIR, ["rev-parse", "HEAD"]);
  console.log(`PUBLISHED_COMMIT=${TARGET_REPO_URL}/commit/${pushedHash}`);
}

main();
