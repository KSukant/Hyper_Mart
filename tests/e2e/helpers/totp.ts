/**
 * Tier 1 (ADM-001) signs in with a password plus an authenticator code.
 * The secret comes from the backend's own setup response while the test signs in (never printed),
 * is kept in a git-ignored file for this run only, and global-setup deletes it so every run starts fresh.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const TOTP_STATE_FILE = path.join(process.cwd(), "test-results", ".totp-state.json");

interface TotpEntry {
  secret: string;
  lastStep: number;
}
type TotpState = Record<string, TotpEntry>;

function readState(): TotpState {
  try {
    return JSON.parse(fs.readFileSync(TOTP_STATE_FILE, "utf8")) as TotpState;
  } catch {
    return {};
  }
}

function writeState(s: TotpState): void {
  fs.mkdirSync(path.dirname(TOTP_STATE_FILE), { recursive: true });
  fs.writeFileSync(TOTP_STATE_FILE, JSON.stringify(s));
}

function base32Decode(input: string): Buffer {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const ch of input.replace(/=+$/, "").toUpperCase()) {
    const v = alphabet.indexOf(ch);
    if (v >= 0) bits += v.toString(2).padStart(5, "0");
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) bytes.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(bytes);
}

function codeAt(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac("sha1", base32Decode(secret)).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1_000_000).padStart(6, "0");
}

export function rememberTotpSecret(employeeId: string, otpauthUri: string): void {
  const secret = new URL(otpauthUri).searchParams.get("secret");
  if (!secret) throw new Error("setup response had no secret");
  const state = readState();
  state[employeeId] = { secret, lastStep: 0 };
  writeState(state);
}

export function hasTotpSecret(employeeId: string): boolean {
  return Boolean(readState()[employeeId]);
}

/**
 * A code the backend has not seen yet. It accepts the previous, current and next 30-second step
 * but never a step it already used, so each sign-in takes the first free one.
 */
export async function nextTotpCode(employeeId: string): Promise<string> {
  const state = readState();
  const entry = state[employeeId];
  if (!entry) throw new Error(`no TOTP secret remembered for ${employeeId}`);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const current = Math.floor(Date.now() / 30_000);
    const step = Math.max(entry.lastStep + 1, current - 1);
    if (step <= current + 1) {
      entry.lastStep = step;
      writeState(state);
      return codeAt(entry.secret, step);
    }
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error("no unused TOTP step became available");
}
