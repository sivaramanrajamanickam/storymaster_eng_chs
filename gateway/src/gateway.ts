import { type DB } from "./db.ts";
import { fail, getSettings, reserve, settle } from "./ledger.ts";
import { costMicro, getPrice, type Usage } from "./pricing.ts";
import { HttpError, b64decode, b64encode } from "./util.ts";

export interface Env {
  DB: DB;
  ADMIN_TOKEN: string;
  SESSION_SECRET: string;
  GEMINI_API_KEY: string;
  GOOGLE_CLIENT_ID: string;
  GOOGLE_CLIENT_SECRET: string;
  GOOGLE_REFRESH_TOKEN: string;
  DRIVE_ROOT_FOLDER_ID?: string;
  TEXT_MODEL?: string;
  IMAGE_MODEL?: string;
  TTS_MODEL?: string;
  VIDEO_MODEL?: string;
}
export interface Ctx { env: Env; db: DB; fetch: typeof fetch; now: () => number }

export const models = (env: Env) => ({
  text: env.TEXT_MODEL ?? "gemini-2.5-flash",
  image: env.IMAGE_MODEL ?? "gemini-2.5-flash-image",
  tts: env.TTS_MODEL ?? "gemini-2.5-flash-preview-tts",
  video: env.VIDEO_MODEL ?? "veo-3.0-fast-generate-001",
});

export interface GuardOpts {
  model: string; project: string; student?: string | null;
  requestKey: string; estimate: Usage;
}

/**
 * THE gateway. Every provider call in the whole system goes through here:
 * price lookup (unknown model rejected) -> estimate -> atomic reservation -> call -> reconcile -> ledger.
 */
export async function guarded<T>(
  ctx: Ctx, o: GuardOpts, call: (txn: string) => Promise<{ result: T; usage: Usage }>,
): Promise<{ result: T; txn: string; costMicro: number }> {
  const price = await getPrice(ctx.db, o.model);
  const s = await getSettings(ctx.db);
  if (price.kind === "video" && !s.video_enabled) {
    throw new HttpError(403, "Video generation is disabled. Enable it in settings and approve the cost first.", { code: "video_disabled" });
  }
  const est = Math.ceil(costMicro(price, o.estimate, s.usd_myr) * s.estimate_safety);
  const r = await reserve(ctx.db, {
    provider: price.provider, model: o.model, project: o.project, kind: price.kind,
    student: o.student, requestKey: o.requestKey, estMicro: est, pricingVersion: price.version,
  }, ctx.now());
  if (!r.ok) throw new HttpError(429, r.message, { code: r.reason });
  let out: { result: T; usage: Usage };
  try {
    out = await call(r.txn);
  } catch (e) {
    await fail(ctx.db, r.txn, String((e as Error).message ?? e));
    throw e;
  }
  const actual = costMicro(price, out.usage, s.usd_myr);
  await settle(ctx.db, r.txn, actual, out.usage, actual > est ? "actual exceeded estimate" : undefined);
  return { result: out.result, txn: r.txn, costMicro: actual };
}

/** Settle a transaction that was started earlier (video: charged when the job finishes). */
export { b64decode, b64encode };
