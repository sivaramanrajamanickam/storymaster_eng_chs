import { type DB, exec, one } from "./db.ts";
import type { Ctx } from "./gateway.ts";
import { HttpError, b64decode, b64encode } from "./util.ts";

export const SECRET_NAMES = [
  "GEMINI_API_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN", "DRIVE_ROOT_FOLDER_ID",
] as const;
export type SecretName = (typeof SECRET_NAMES)[number];

const enc = new TextEncoder();

async function aesKey(secret: string): Promise<CryptoKey> {
  const raw = await crypto.subtle.digest("SHA-256", enc.encode("storymaster-secrets:" + secret));
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function encrypt(secret: string, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(secret), enc.encode(plain)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv, 0); out.set(ct, iv.length);
  return b64encode(out);
}

export async function decrypt(secret: string, blob: string): Promise<string> {
  const all = b64decode(blob);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.slice(0, 12) }, await aesKey(secret), all.slice(12));
  return new TextDecoder().decode(plain);
}

export async function putSecret(db: DB, sessionSecret: string, name: SecretName, value: string, now: number): Promise<void> {
  await exec(db, "INSERT INTO secrets(name,value,updated) VALUES(?,?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value, updated=excluded.updated",
    name, await encrypt(sessionSecret, value), now);
}
export async function clearSecret(db: DB, name: SecretName): Promise<void> {
  await exec(db, "DELETE FROM secrets WHERE name=?", name);
}

/** A key entered on the phone wins over one set on the server. Empty string if neither exists. */
export async function getSecret(ctx: Ctx, name: SecretName): Promise<string> {
  const row = await one<{ value: string }>(ctx.db, "SELECT value FROM secrets WHERE name=?", name);
  if (row) {
    try { return await decrypt(ctx.env.SESSION_SECRET, row.value); } catch { /* secret rotated: fall through */ }
  }
  return ((ctx.env as unknown as Record<string, string | undefined>)[name] ?? "").trim();
}

export async function secretStatus(ctx: Ctx) {
  const out = [];
  for (const name of SECRET_NAMES) {
    const row = await one(ctx.db, "SELECT 1 x FROM secrets WHERE name=?", name);
    const v = await getSecret(ctx, name);
    out.push({
      name, configured: v.length > 0, source: row ? "phone" : v ? "server" : "none",
      hint: v ? (name === "DRIVE_ROOT_FOLDER_ID" ? v : "…" + v.slice(-4)) : "",
    });
  }
  return out;
}

export function parseSecretName(v: unknown): SecretName {
  if (typeof v !== "string" || !(SECRET_NAMES as readonly string[]).includes(v)) throw new HttpError(400, "Unknown key name");
  return v as SecretName;
}
