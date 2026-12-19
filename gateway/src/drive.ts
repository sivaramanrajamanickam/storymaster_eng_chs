import type { Ctx } from "./gateway.ts";
import { getSecret, putSecret } from "./secrets.ts";
import { HttpError } from "./util.ts";

// Files are stored in the owner's own Google Drive using an OAuth refresh token
// (a service account has no storage quota of its own, so it cannot own the files).
// The teacher connects Drive from the phone with Google's "device code" sign-in.

let cached: { token: string; exp: number } | null = null;
export function resetDriveTokenCache() { cached = null; }

async function accessToken(ctx: Ctx): Promise<string> {
  const now = ctx.now();
  if (cached && cached.exp > now + 60_000) return cached.token;
  const [id, secret, refresh] = await Promise.all([
    getSecret(ctx, "GOOGLE_CLIENT_ID"), getSecret(ctx, "GOOGLE_CLIENT_SECRET"), getSecret(ctx, "GOOGLE_REFRESH_TOKEN"),
  ]);
  if (!id || !secret || !refresh) throw new HttpError(503, "Google Drive is not connected yet. Connect it in Teacher > Settings.", { code: "no_drive" });
  const res = await ctx.fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: "refresh_token" }),
  });
  const d: any = await res.json().catch(() => ({}));
  if (!res.ok || !d.access_token) throw new HttpError(502, "Google Drive sign-in failed: " + (d.error_description ?? res.status), { code: "drive_auth" });
  cached = { token: d.access_token, exp: now + (d.expires_in ?? 3000) * 1000 };
  return cached.token;
}

/** Step 1 of connecting Drive from the phone: Google gives a short code the teacher types at google.com/device. */
export async function driveDeviceStart(ctx: Ctx) {
  const id = await getSecret(ctx, "GOOGLE_CLIENT_ID");
  if (!id) throw new HttpError(400, "Add the Google client ID and secret first.", { code: "no_client" });
  const res = await ctx.fetch("https://oauth2.googleapis.com/device/code", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, scope: "https://www.googleapis.com/auth/drive.file" }),
  });
  const d: any = await res.json().catch(() => ({}));
  if (!res.ok || !d.device_code) throw new HttpError(502, "Google refused: " + (d.error_description ?? d.error ?? res.status), { code: "drive_auth" });
  return { device_code: d.device_code as string, user_code: d.user_code as string, verification_url: (d.verification_url ?? "https://www.google.com/device") as string, interval: (d.interval ?? 5) as number };
}

/** Step 2: poll until the teacher approves. Saves the refresh token on success. */
export async function driveDevicePoll(ctx: Ctx, deviceCode: string): Promise<"pending" | "connected"> {
  const [id, secret] = await Promise.all([getSecret(ctx, "GOOGLE_CLIENT_ID"), getSecret(ctx, "GOOGLE_CLIENT_SECRET")]);
  const res = await ctx.fetch("https://oauth2.googleapis.com/token", {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: id, client_secret: secret, device_code: deviceCode, grant_type: "urn:ietf:params:oauth:grant-type:device_code" }),
  });
  const d: any = await res.json().catch(() => ({}));
  if (d.error === "authorization_pending" || d.error === "slow_down") return "pending";
  if (!res.ok || !d.refresh_token) throw new HttpError(400, "Drive connection failed: " + (d.error_description ?? d.error ?? res.status), { code: "drive_auth" });
  await putSecret(ctx.db, ctx.env.SESSION_SECRET, "GOOGLE_REFRESH_TOKEN", d.refresh_token, ctx.now());
  resetDriveTokenCache();
  return "connected";
}

export async function ensureFolder(ctx: Ctx, name: string, parent?: string): Promise<string> {
  const tok = await accessToken(ctx);
  const res = await ctx.fetch("https://www.googleapis.com/drive/v3/files?fields=id", {
    method: "POST",
    headers: { authorization: `Bearer ${tok}`, "content-type": "application/json" },
    body: JSON.stringify({ name, mimeType: "application/vnd.google-apps.folder", ...(parent ? { parents: [parent] } : {}) }),
  });
  const d: any = await res.json().catch(() => ({}));
  if (!res.ok || !d.id) throw new HttpError(502, `Drive folder create failed (${res.status})`, { code: "drive_error" });
  return d.id;
}

/** Content is either raw bytes or an already-base64 string (sent with Content-Transfer-Encoding: base64, no decoding needed). */
export type FileData = Uint8Array | { b64: string };

export async function uploadFile(ctx: Ctx, name: string, mime: string, data: FileData, parent: string): Promise<string> {
  const tok = await accessToken(ctx);
  const boundary = "sm" + Math.random().toString(36).slice(2);
  const enc = new TextEncoder();
  const isB64 = !(data instanceof Uint8Array);
  const head = enc.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent] })}\r\n` +
    `--${boundary}\r\nContent-Type: ${mime}\r\n${isB64 ? "Content-Transfer-Encoding: base64\r\n" : ""}\r\n`);
  const payload = isB64 ? enc.encode((data as { b64: string }).b64) : (data as Uint8Array);
  const tail = enc.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + payload.length + tail.length);
  body.set(head, 0); body.set(payload, head.length); body.set(tail, head.length + payload.length);
  const res = await ctx.fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", {
    method: "POST",
    headers: { authorization: `Bearer ${tok}`, "content-type": `multipart/related; boundary=${boundary}` },
    body,
  });
  const d: any = await res.json().catch(() => ({}));
  if (!res.ok || !d.id) throw new HttpError(502, `Drive upload failed (${res.status})`, { code: "drive_error" });
  return d.id;
}

export async function downloadFile(ctx: Ctx, fileId: string, range?: string | null): Promise<Response> {
  const tok = await accessToken(ctx);
  const headers: Record<string, string> = { authorization: `Bearer ${tok}` };
  if (range) headers.range = range;
  const res = await ctx.fetch(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`, { headers });
  if (!res.ok && res.status !== 206) throw new HttpError(502, `Drive download failed (${res.status})`, { code: "drive_error" });
  return res;
}
