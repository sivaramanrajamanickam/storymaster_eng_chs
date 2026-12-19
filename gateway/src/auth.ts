import { HttpError } from "./util.ts";

export interface Session { role: "student" | "teacher"; sid?: string; cid?: string; exp: number }

const enc = new TextEncoder();
const b64u = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

async function key(secret: string) {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

export async function signSession(secret: string, s: Session): Promise<string> {
  const body = b64u(enc.encode(JSON.stringify(s)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await key(secret), enc.encode(body)));
  return `${body}.${b64u(sig)}`;
}

export async function verifySession(secret: string, token: string | null, now: number): Promise<Session> {
  if (!token) throw new HttpError(401, "Not signed in");
  const [body, sig] = token.split(".");
  if (!body || !sig) throw new HttpError(401, "Bad token");
  let ok = false;
  try { ok = await crypto.subtle.verify("HMAC", await key(secret), unb64u(sig), enc.encode(body)); } catch { /* bad base64 */ }
  if (!ok) throw new HttpError(401, "Bad token");
  const s = JSON.parse(new TextDecoder().decode(unb64u(body))) as Session;
  if (s.exp < now) throw new HttpError(401, "Session expired, please sign in again");
  return s;
}

/** Constant-time-ish string compare for the teacher password. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
