export const MYT_OFFSET_MS = 8 * 3600 * 1000;

export function mytParts(now: number): { month: string; day: string } {
  const iso = new Date(now + MYT_OFFSET_MS).toISOString();
  return { month: iso.slice(0, 7), day: iso.slice(0, 10) };
}

export function uid(prefix: string): string {
  const b = new Uint8Array(9);
  crypto.getRandomValues(b);
  return prefix + "_" + [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

export const microToRM = (m: number): number => Math.round(m) / 1_000_000;
export const rmToMicro = (rm: number): number => Math.round(rm * 1_000_000);

export class HttpError extends Error {
  status: number;
  extra: Record<string, unknown>;
  constructor(status: number, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

export function b64encode(bytes: Uint8Array): string {
  let s = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) s += String.fromCharCode(...bytes.subarray(i, i + chunk));
  return btoa(s);
}
export function b64decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
