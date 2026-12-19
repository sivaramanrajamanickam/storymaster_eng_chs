import { type DB, exec, many, one } from "./db.ts";
import { HttpError, mytParts, rmToMicro, uid } from "./util.ts";

export interface Settings {
  monthly_cap_rm: number;
  daily_cap_rm: number;
  per_request_cap_rm: number;
  per_student_daily_cap_rm: number;
  provider_caps_rm: Record<string, number>;
  project_caps_rm: Record<string, number>;
  alert_pct: number;
  warn_pct: number;
  stop_pct: number;
  emergency_stop: boolean;
  usd_myr: number;
  max_retries: number;
  estimate_safety: number;
  video_enabled: boolean;
  tier_thresholds: number[];       // class points needed for tier 1..4
  base_minutes: number;
  min_minutes: number;
  max_minutes: number;
}

export const DEFAULT_SETTINGS: Settings = {
  monthly_cap_rm: 100,
  daily_cap_rm: 10,
  per_request_cap_rm: 6,
  per_student_daily_cap_rm: 1,
  provider_caps_rm: { gemini: 100 },
  project_caps_rm: { story: 30, comic: 40, voice: 15, animation: 15 },
  alert_pct: 50,
  warn_pct: 75,
  stop_pct: 90,
  emergency_stop: false,
  usd_myr: 4.5,
  max_retries: 2,
  estimate_safety: 1.3,
  video_enabled: false,
  tier_thresholds: [0, 100, 300, 600],
  base_minutes: 20,
  min_minutes: 10,
  max_minutes: 60,
};

export async function getSettings(db: DB): Promise<Settings> {
  const rows = await many<{ key: string; value: string }>(db, "SELECT key,value FROM settings");
  const s: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const r of rows) {
    try { s[r.key] = JSON.parse(r.value); } catch { /* ignore corrupt value, keep default */ }
  }
  return s as unknown as Settings;
}

export async function setSettings(db: DB, patch: Record<string, unknown>): Promise<void> {
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in DEFAULT_SETTINGS)) throw new HttpError(400, `Unknown setting ${k}`);
    if (typeof v !== typeof (DEFAULT_SETTINGS as unknown as Record<string, unknown>)[k]) {
      throw new HttpError(400, `Setting ${k} has the wrong type`);
    }
    await exec(db, "INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", k, JSON.stringify(v));
  }
}

export interface ReserveReq {
  provider: string; model: string; project: string; kind: string;
  student?: string | null; requestKey: string; estMicro: number; pricingVersion?: string;
}
export type ReserveResult = { ok: true; txn: string } | { ok: false; reason: string; message: string };

/** Counted spend: settled rows count at actual cost, reserved rows at their reserved maximum. */
const SUM = (cond: string) =>
  `COALESCE((SELECT SUM(CASE WHEN status='settled' THEN COALESCE(actual_micro,est_micro) ELSE est_micro END)
             FROM ledger WHERE status IN ('reserved','settled') AND ${cond}),0)`;

const HUGE = Number.MAX_SAFE_INTEGER;

/**
 * Atomically reserve budget. The whole check-and-insert is ONE SQL statement, so two simultaneous
 * requests can never both pass a check that only one of them fits in.
 */
export async function reserve(db: DB, r: ReserveReq, now = Date.now()): Promise<ReserveResult> {
  const s = await getSettings(db);
  if (s.emergency_stop) return { ok: false, reason: "emergency_stop", message: "Emergency stop is ON. All AI calls are disabled." };
  if (!(r.estMicro >= 0) || !Number.isFinite(r.estMicro)) return { ok: false, reason: "bad_estimate", message: "Invalid cost estimate." };
  const est = Math.ceil(r.estMicro);
  if (est > rmToMicro(s.per_request_cap_rm)) {
    return { ok: false, reason: "per_request_cap", message: `Estimated cost RM${(est / 1e6).toFixed(2)} is over the per-request cap RM${s.per_request_cap_rm}.` };
  }
  // Retry cap: failed attempts of the same logical request.
  const failed = await one<{ n: number }>(db, "SELECT COUNT(*) n FROM ledger WHERE request_key=? AND status='failed'", r.requestKey);
  if ((failed?.n ?? 0) > s.max_retries) {
    return { ok: false, reason: "retry_cap", message: "This request already failed too many times. Not retrying automatically." };
  }
  const { month, day } = mytParts(now);
  const monthlyLimit = Math.floor(rmToMicro(s.monthly_cap_rm) * s.stop_pct / 100);
  const dailyLimit = rmToMicro(s.daily_cap_rm);
  const providerCap = s.provider_caps_rm[r.provider];
  const projectCap = s.project_caps_rm[r.project];
  const studentCap = rmToMicro(s.per_student_daily_cap_rm);
  const txn = uid("txn");
  const changes = await exec(db,
    `INSERT INTO ledger(id,ts,month,day,provider,model,project,student,kind,request_key,est_micro,status,pricing_version)
     SELECT ?,?,?,?,?,?,?,?,?,?,?,'reserved',?
     WHERE ${SUM("month=?")} + ? <= ?
       AND ${SUM("day=?")} + ? <= ?
       AND ${SUM("month=? AND provider=?")} + ? <= ?
       AND ${SUM("month=? AND project=?")} + ? <= ?
       AND (? IS NULL OR ${SUM("day=? AND student=?")} + ? <= ?)`,
    txn, now, month, day, r.provider, r.model, r.project, r.student ?? null, r.kind, r.requestKey, est, r.pricingVersion ?? null,
    month, est, monthlyLimit,
    day, est, dailyLimit,
    month, r.provider, est, providerCap === undefined ? HUGE : rmToMicro(providerCap),
    month, r.project, est, projectCap === undefined ? HUGE : rmToMicro(projectCap),
    r.student ?? null, day, r.student ?? null, est, studentCap);
  if (changes === 1) return { ok: true, txn };
  return diagnose(db, r, est, now, s);
}

async function spent(db: DB, cond: string, ...p: unknown[]): Promise<number> {
  const row = await one<{ v: number }>(db, `SELECT ${SUM(cond)} AS v`, ...p);
  return row?.v ?? 0;
}

async function diagnose(db: DB, r: ReserveReq, est: number, now: number, s: Settings): Promise<ReserveResult> {
  const { month, day } = mytParts(now);
  const rm = (m: number) => "RM" + (m / 1e6).toFixed(2);
  const checks: Array<[string, number, number, string]> = [
    ["monthly_stop", await spent(db, "month=?", month), Math.floor(rmToMicro(s.monthly_cap_rm) * s.stop_pct / 100), `Monthly budget reached the ${s.stop_pct}% stop line`],
    ["daily_cap", await spent(db, "day=?", day), rmToMicro(s.daily_cap_rm), "Daily cap reached"],
  ];
  if (s.provider_caps_rm[r.provider] !== undefined)
    checks.push(["provider_cap", await spent(db, "month=? AND provider=?", month, r.provider), rmToMicro(s.provider_caps_rm[r.provider]), `Provider cap for ${r.provider} reached`]);
  if (s.project_caps_rm[r.project] !== undefined)
    checks.push(["project_cap", await spent(db, "month=? AND project=?", month, r.project), rmToMicro(s.project_caps_rm[r.project]), `Budget for "${r.project}" reached`]);
  if (r.student)
    checks.push(["student_cap", await spent(db, "day=? AND student=?", day, r.student), rmToMicro(s.per_student_daily_cap_rm), "Per-student daily cap reached"]);
  for (const [reason, used, limit, msg] of checks) {
    if (used + est > limit) return { ok: false, reason, message: `${msg} (${rm(used)} used + ${rm(est)} requested > ${rm(limit)}).` };
  }
  return { ok: false, reason: "busy", message: "Budget changed while checking; please retry." };
}

export async function settle(db: DB, txn: string, actualMicro: number, usage: unknown, note?: string): Promise<void> {
  const n = await exec(db,
    "UPDATE ledger SET status='settled', actual_micro=?, usage_json=?, note=? WHERE id=? AND status='reserved'",
    Math.ceil(actualMicro), JSON.stringify(usage ?? null), note ?? null, txn);
  if (n !== 1) throw new HttpError(409, `Transaction ${txn} is not in reserved state`);
}

/** Provider call failed. If it may still have billed (unknown), use settle() with the estimate instead. */
export async function fail(db: DB, txn: string, note: string): Promise<void> {
  await exec(db, "UPDATE ledger SET status='failed', actual_micro=0, note=? WHERE id=? AND status='reserved'", note.slice(0, 300), txn);
}

/** Release reservations that never settled (worker crashed mid-flight) after a grace period. */
export async function expireStale(db: DB, now = Date.now(), graceMs = 2 * 3600 * 1000): Promise<number> {
  return exec(db, "UPDATE ledger SET status='expired', note='stale reservation' WHERE status='reserved' AND ts<?", now - graceMs);
}

export async function summary(db: DB, now = Date.now()) {
  const s = await getSettings(db);
  const { month, day } = mytParts(now);
  const cap = rmToMicro(s.monthly_cap_rm);
  const settled = (await one<{ v: number }>(db, "SELECT COALESCE(SUM(COALESCE(actual_micro,est_micro)),0) v FROM ledger WHERE month=? AND status='settled'", month))!.v;
  const reserved = (await one<{ v: number }>(db, "SELECT COALESCE(SUM(est_micro),0) v FROM ledger WHERE month=? AND status='reserved'", month))!.v;
  const today = await spent(db, "day=?", day);
  const byProvider = await many<{ k: string; v: number }>(db, "SELECT provider k, SUM(COALESCE(actual_micro,est_micro)) v FROM ledger WHERE month=? AND status='settled' GROUP BY provider", month);
  const byProject = await many<{ k: string; v: number }>(db, "SELECT project k, SUM(COALESCE(actual_micro,est_micro)) v FROM ledger WHERE month=? AND status='settled' GROUP BY project", month);
  const pct = cap > 0 ? ((settled + reserved) / cap) * 100 : 100;
  const state = s.emergency_stop ? "EMERGENCY_STOP" : pct >= s.stop_pct ? "STOPPED" : pct >= s.warn_pct ? "WARNING" : pct >= s.alert_pct ? "ALERT" : "OPERATIONAL";
  const rm = (m: number) => m / 1e6;
  return {
    state, month, monthly_cap_rm: s.monthly_cap_rm,
    spent_rm: rm(settled), reserved_rm: rm(reserved), available_rm: rm(Math.max(0, cap - settled - reserved)),
    today_rm: rm(today), consumed_pct: Math.round(pct * 10) / 10,
    by_provider_rm: Object.fromEntries(byProvider.map((r) => [r.k, rm(r.v)])),
    by_project_rm: Object.fromEntries(byProject.map((r) => [r.k, rm(r.v)])),
    rules: { alert_pct: s.alert_pct, warn_pct: s.warn_pct, stop_pct: s.stop_pct, emergency_stop: s.emergency_stop },
  };
}

export async function recent(db: DB, limit = 50) {
  return many(db, "SELECT id,ts,provider,model,project,kind,est_micro,actual_micro,status,note FROM ledger ORDER BY ts DESC LIMIT ?", limit);
}
