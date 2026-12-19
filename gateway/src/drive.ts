import { type Ctx } from "./gateway.ts";
import { HttpError } from "./util.ts";

// Files are stored in the owner's own Google Drive using an OAuth refresh token
// (a service account has no storage quota of its own, so it cannot own the files).

let cached: { token: string; exp: number } | null = null;

async function accessToken(ctx: Ctx): Promise<string> {
  const now = ctx.now();
  if (cached && cached.exp > now + 60_000) return cached.token;
  const res = await ctx.fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: ctx.env.GOOGLE_CLIENT_ID, client_secret: ctx.env.GOOGLE_CLIENT_SECRET,
      refresh_token: ctx.env.GOOGLE_REFRESH_TOKEN, grant_type: "refresh_token",
    }),
  });
  const d: any = await res.json().catch(() => ({}));
  if (!res.ok || !d.access_token) throw new HttpError(502, "Google Drive sign-in failed: " + (d.error_description ?? res.status), { code: "drive_auth" });
  cached = { token: d.access_token, exp: now + (d.expires_in ?? 3000) * 1000 };
  return cached.token;
}
export function resetDriveTokenCache() { cached = null; }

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

export async function uploadFile(ctx: Ctx, name: string, mime: string, bytes: Uint8Array, parent: string): Promise<string> {
  const tok = await accessToken(ctx);
  const boundary = "sm" + Math.random().toString(36).slice(2);
  const enc = new TextEncoder();
  const head = enc.encode(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name, parents: [parent] })}\r\n` +
    `--${boundary}\r\nContent-Type: ${mime}\r\n\r\n`);
  const tail = enc.encode(`\r\n--${boundary}--`);
  const body = new Uint8Array(head.length + bytes.length + tail.length);
  body.set(head, 0); body.set(bytes, head.length); body.set(tail, head.length + bytes.length);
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
