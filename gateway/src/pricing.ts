import { type DB, many, one, exec } from "./db.ts";
import { HttpError } from "./util.ts";

export interface Price {
  model: string; provider: string; kind: "text" | "image" | "tts" | "video";
  in_usd_per_mtok: number | null; out_usd_per_mtok: number | null;
  usd_per_item: number | null; usd_per_second: number | null;
  version: string; verified: number;
}

// Default seed. These are PLACEHOLDER list prices: verified=0 until the owner confirms them on the
// provider pricing page and marks them verified in the dashboard. The gateway still refuses any
// model that is not in this table at all ("no unknown model pricing").
export const DEFAULT_PRICES: Price[] = [
  { model: "gemini-2.5-flash", provider: "gemini", kind: "text", in_usd_per_mtok: 0.30, out_usd_per_mtok: 2.50, usd_per_item: null, usd_per_second: null, version: "v1", verified: 0 },
  { model: "gemini-2.5-flash-image", provider: "gemini", kind: "image", in_usd_per_mtok: null, out_usd_per_mtok: null, usd_per_item: 0.039, usd_per_second: null, version: "v1", verified: 0 },
  { model: "gemini-2.5-flash-preview-tts", provider: "gemini", kind: "tts", in_usd_per_mtok: 0.50, out_usd_per_mtok: 10.0, usd_per_item: null, usd_per_second: null, version: "v1", verified: 0 },
  { model: "veo-3.0-fast-generate-001", provider: "gemini", kind: "video", in_usd_per_mtok: null, out_usd_per_mtok: null, usd_per_item: null, usd_per_second: 0.15, version: "v1", verified: 0 },
];

export async function seedPricing(db: DB): Promise<void> {
  for (const p of DEFAULT_PRICES) {
    await exec(db,
      `INSERT OR IGNORE INTO pricing(model,provider,kind,in_usd_per_mtok,out_usd_per_mtok,usd_per_item,usd_per_second,version,verified)
       VALUES(?,?,?,?,?,?,?,?,?)`,
      p.model, p.provider, p.kind, p.in_usd_per_mtok, p.out_usd_per_mtok, p.usd_per_item, p.usd_per_second, p.version, p.verified);
  }
}

export async function getPrice(db: DB, model: string): Promise<Price> {
  const p = await one<Price>(db, "SELECT * FROM pricing WHERE model=?", model);
  if (!p) throw new HttpError(422, `No pricing configured for model "${model}". Request rejected.`, { code: "unknown_pricing" });
  return p;
}
export async function allPrices(db: DB): Promise<Price[]> {
  return many<Price>(db, "SELECT * FROM pricing ORDER BY model");
}

const usdToMicroRM = (usd: number, usdMyr: number) => Math.ceil(usd * usdMyr * 1_000_000);

export interface Usage { inTok?: number; outTok?: number; items?: number; seconds?: number }

/** Cost in micro-RM for a given usage (used for both estimates and actuals). */
export function costMicro(p: Price, u: Usage, usdMyr: number): number {
  let usd = 0;
  if (p.kind === "text" || p.kind === "tts") {
    usd = ((u.inTok ?? 0) * (p.in_usd_per_mtok ?? 0) + (u.outTok ?? 0) * (p.out_usd_per_mtok ?? 0)) / 1_000_000;
  } else if (p.kind === "image") {
    usd = (u.items ?? 1) * (p.usd_per_item ?? 0);
  } else if (p.kind === "video") {
    usd = (u.seconds ?? 0) * (p.usd_per_second ?? 0);
  }
  return usdToMicroRM(usd, usdMyr);
}

/** Rough token estimate, deliberately pessimistic (1 token per 2.5 chars; CJK-safe). */
export const estTokens = (text: string): number => Math.ceil(text.length / 2.5) + 8;
