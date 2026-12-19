import { type DB, exec, many, one } from "./db.ts";
import { type Settings } from "./ledger.ts";
import { HttpError, mytParts, uid } from "./util.ts";

export const TIERS = ["Story", "Comic", "Comic + Voice", "Animation"];

/** Highest tier (1-4) the class has unlocked: needs enough collective points, capped by the teacher's lock. */
export function unlockedTier(classPoints: number, s: Pick<Settings, "tier_thresholds">, teacherLock: number): number {
  let t = 1;
  s.tier_thresholds.forEach((need, i) => { if (classPoints >= need) t = i + 1; });
  return Math.max(1, Math.min(t, teacherLock, 4));
}

/** Daily viewing minutes grow with a student's own behaviour points, within teacher-set bounds. */
export function allowanceMinutes(points: number, override: number | null, s: Pick<Settings, "base_minutes" | "min_minutes" | "max_minutes">): number {
  if (override !== null && override !== undefined) return Math.max(0, override);
  const m = s.base_minutes + Math.floor(points / 5);
  return Math.max(s.min_minutes, Math.min(s.max_minutes, m));
}

export const POINTS = { attendance: 2, read: 5, quizPerCorrect: 2, predict: 2, discuss: 3, vote: 1, write: 5 };

export async function classPoints(db: DB, classId: string): Promise<number> {
  const r = await one<{ v: number }>(db, "SELECT COALESCE(SUM(points),0) v FROM behaviour WHERE class_id=?", classId);
  return Math.max(0, r?.v ?? 0);
}
export async function studentPoints(db: DB, studentId: string): Promise<number> {
  const r = await one<{ v: number }>(db, "SELECT COALESCE(SUM(points),0) v FROM behaviour WHERE student_id=?", studentId);
  return Math.max(0, r?.v ?? 0);
}

/** Returns false when the same award was already given (e.g. same attendance day, same episode read). */
export async function award(db: DB, classId: string, studentId: string, kind: string, points: number, ref: string, now: number): Promise<boolean> {
  const { day } = mytParts(now);
  // "read" and "quiz" are once per episode ever; the unique index covers (student, kind, ref, day), so check explicitly.
  if (kind === "read" || kind === "quiz" || kind.startsWith("lit_")) {
    const prior = await one(db, "SELECT 1 x FROM behaviour WHERE student_id=? AND kind=? AND ref=?", studentId, kind, ref);
    if (prior) return false;
  }
  const n = await exec(db,
    "INSERT OR IGNORE INTO behaviour(id,class_id,student_id,kind,points,ref,day,ts) VALUES(?,?,?,?,?,?,?,?)",
    uid("bh"), classId, studentId, kind, points, ref, day, now);
  return n === 1;
}

export async function secondsToday(db: DB, studentId: string, now: number): Promise<number> {
  const { day } = mytParts(now);
  const r = await one<{ seconds: number }>(db, "SELECT seconds FROM view_log WHERE student_id=? AND day=?", studentId, day);
  return r?.seconds ?? 0;
}

export async function addViewSeconds(db: DB, studentId: string, seconds: number, now: number): Promise<void> {
  if (!(seconds >= 0) || seconds > 300) throw new HttpError(400, "Invalid view time");
  const { day } = mytParts(now);
  await exec(db,
    "INSERT INTO view_log(student_id,day,seconds) VALUES(?,?,?) ON CONFLICT(student_id,day) DO UPDATE SET seconds=seconds+excluded.seconds",
    studentId, day, Math.floor(seconds));
}

export async function studentStatus(db: DB, studentId: string, s: Settings, now: number) {
  const st = await one<{ id: string; class_id: string; name: string; allowance_override_min: number | null }>(db, "SELECT * FROM students WHERE id=?", studentId);
  if (!st) throw new HttpError(404, "Student not found");
  const cls = await one<{ id: string; name: string; tier_lock: number }>(db, "SELECT id,name,tier_lock FROM classes WHERE id=?", st.class_id);
  if (!cls) throw new HttpError(404, "Class not found");
  const cp = await classPoints(db, cls.id);
  const sp = await studentPoints(db, st.id);
  const allowance = allowanceMinutes(sp, st.allowance_override_min, s);
  const used = await secondsToday(db, st.id, now);
  const tier = unlockedTier(cp, s, cls.tier_lock);
  const next = s.tier_thresholds[tier] ?? null; // threshold of the next tier (index = tier)
  return {
    student: { id: st.id, name: st.name }, class: { id: cls.id, name: cls.name },
    points: sp, class_points: cp, tier, tier_name: TIERS[tier - 1],
    next_tier_at: tier < 4 && tier < cls.tier_lock ? next : null,
    allowance_minutes: allowance, used_seconds: used,
    remaining_seconds: Math.max(0, allowance * 60 - used),
  };
}

export async function roster(db: DB, classId: string) {
  return many(db,
    `SELECT s.id, s.name, s.allowance_override_min,
            COALESCE((SELECT SUM(points) FROM behaviour b WHERE b.student_id=s.id),0) AS points
     FROM students s WHERE s.class_id=? ORDER BY s.name`, classId);
}
