import { safeEqual, type Session, signSession, verifySession } from "./auth.ts";
import { addViewSeconds, award, classPoints, POINTS, roster, studentStatus, TIERS, unlockedTier } from "./classes.ts";
import { exec, many, one } from "./db.ts";
import { downloadFile } from "./drive.ts";
import { type Ctx } from "./gateway.ts";
import { expireStale, getSettings, recent, setSettings, summary } from "./ledger.ts";
import { generateComicPanel, generateStory, generateVoicePanel, levelLabel, listAssets, pollVideo, startVideo, type StoryJson } from "./pipeline.ts";
import { driveDevicePoll, driveDeviceStart } from "./drive.ts";
import { testGeminiKey } from "./gemini.ts";
import { clearSecret, parseSecretName, putSecret, secretStatus } from "./secrets.ts";
import { allPrices, seedPricing } from "./pricing.ts";
import { dashboardHtml } from "./dashboard.ts";
import { HttpError, json, uid } from "./util.ts";

const SESSION_MS = 30 * 24 * 3600 * 1000;

function code6(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const b = new Uint8Array(6); crypto.getRandomValues(b);
  return [...b].map((x) => alphabet[x % alphabet.length]).join("");
}

async function body<T = any>(req: Request): Promise<T> {
  try { return (await req.json()) as T; } catch { throw new HttpError(400, "Body must be JSON"); }
}
const str = (v: unknown, name: string, max = 200): string => {
  if (typeof v !== "string" || !v.trim() || v.length > max) throw new HttpError(400, `${name} is required`);
  return v.trim();
};

export async function handle(req: Request, ctx: Ctx): Promise<Response> {
  try {
    return await route(req, ctx);
  } catch (e) {
    if (e instanceof HttpError) return json({ error: e.message, ...e.extra }, e.status);
    console.error("unhandled", e);
    return json({ error: "Internal error" }, 500);
  }
}

async function route(req: Request, ctx: Ctx): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname;
  const m = req.method;
  const now = ctx.now();
  const db = ctx.db;

  if (m === "GET" && (path === "/" || path === "/dashboard")) {
    return new Response(dashboardHtml, { headers: { "content-type": "text/html; charset=utf-8" } });
  }
  if (m === "GET" && path === "/health") return json({ ok: true });

  // ---- sign-in ----
  if (m === "POST" && path === "/v1/teacher/login") {
    const b = await body(req);
    if (typeof b.password !== "string" || !ctx.env.ADMIN_TOKEN || !safeEqual(b.password, ctx.env.ADMIN_TOKEN)) throw new HttpError(401, "Wrong password");
    await seedPricing(db);
    return json({ token: await signSession(ctx.env.SESSION_SECRET, { role: "teacher", exp: now + SESSION_MS }) });
  }
  if (m === "POST" && path === "/v1/join") {
    const b = await body(req);
    const cls = await one<{ id: string; name: string }>(db, "SELECT id,name FROM classes WHERE code=?", str(b.code, "code", 12).toUpperCase());
    if (!cls) throw new HttpError(404, "Class code not found");
    const name = str(b.name, "name", 40);
    // Same name in the same class signs back in as the same student.
    let st = await one<{ id: string }>(db, "SELECT id FROM students WHERE class_id=? AND lower(name)=lower(?)", cls.id, name);
    if (!st) {
      const id = uid("st");
      await exec(db, "INSERT INTO students(id,class_id,name,created) VALUES(?,?,?,?)", id, cls.id, name, now);
      st = { id };
    }
    await award(db, cls.id, st.id, "attendance", POINTS.attendance, "", now);
    const token = await signSession(ctx.env.SESSION_SECRET, { role: "student", sid: st.id, cid: cls.id, exp: now + SESSION_MS });
    return json({ token, student_id: st.id, class: cls.name });
  }

  const auth = req.headers.get("authorization");
  const token = auth?.startsWith("Bearer ") ? auth.slice(7) : url.searchParams.get("t");
  const sess = await verifySession(ctx.env.SESSION_SECRET, token, now);
  const teacher = (): Session => {
    if (sess.role !== "teacher") throw new HttpError(403, "Teacher only");
    return sess;
  };
  const settings = await getSettings(db);

  // ---- student ----
  if (m === "GET" && path === "/v1/me") {
    if (sess.role !== "student") throw new HttpError(403, "Student only");
    return json(await studentStatus(db, sess.sid!, settings, now));
  }
  if (m === "GET" && path === "/v1/library") {
    let form = 0;
    if (sess.role === "student") form = (await one<{ form: number }>(db, "SELECT form FROM classes WHERE id=?", sess.cid))?.form ?? 0;
    const eps = await many(db,
      `SELECT e.id, e.n, e.title, n.id AS novel_id, n.title AS novel, n.topic, n.level, n.form
       FROM episodes e JOIN novels n ON n.id=e.novel_id
       WHERE e.status='approved' AND (?=0 OR n.form=0 OR n.form=?) ORDER BY n.created DESC, e.n`, form, form);
    return json({ episodes: eps });
  }
  let mm: RegExpMatchArray | null;
  if (m === "GET" && (mm = path.match(/^\/v1\/episodes\/([\w-]+)$/))) {
    const ep = await one<{ id: string; n: number; title: string; status: string; story_json: string | null }>(db, "SELECT * FROM episodes WHERE id=?", mm[1]);
    if (!ep || !ep.story_json) throw new HttpError(404, "Episode not found");
    let tier = 4;
    if (sess.role === "student") {
      if (ep.status !== "approved") throw new HttpError(404, "Episode not found");
      const cls = await one<{ tier_lock: number }>(db, "SELECT tier_lock FROM classes WHERE id=?", sess.cid);
      tier = unlockedTier(await classPoints(db, sess.cid!), settings, cls?.tier_lock ?? 4);
    }
    const story = JSON.parse(ep.story_json) as StoryJson;
    const quiz = story.quiz.map((q) => (sess.role === "teacher" ? q : { q: q.q, options: q.options }));
    return json({
      id: ep.id, n: ep.n, title: ep.title, status: ep.status, unlocked_tier: tier,
      story: { ...story, quiz }, assets: await listAssets(ctx, ep.id, tier),
    });
  }
  if (m === "GET" && (mm = path.match(/^\/v1\/media\/([\w-]+)$/))) {
    const a = await one<{ drive_file_id: string; mime: string; tier: number; episode_id: string }>(db, "SELECT * FROM assets WHERE id=?", mm[1]);
    if (!a) throw new HttpError(404, "Not found");
    if (sess.role === "student") {
      const ep = await one<{ status: string }>(db, "SELECT status FROM episodes WHERE id=?", a.episode_id);
      const cls = await one<{ tier_lock: number }>(db, "SELECT tier_lock FROM classes WHERE id=?", sess.cid);
      const tier = unlockedTier(await classPoints(db, sess.cid!), settings, cls?.tier_lock ?? 4);
      if (ep?.status !== "approved" || a.tier > tier) throw new HttpError(403, "This tier is not unlocked for your class yet");
      const st = await studentStatus(db, sess.sid!, settings, now);
      if (st.remaining_seconds <= 0) throw new HttpError(403, "Today's viewing time is used up", { code: "time_up" });
    }
    const res = await downloadFile(ctx, a.drive_file_id, req.headers.get("range"));
    const h = new Headers({ "content-type": a.mime, "cache-control": "private, max-age=3600", "accept-ranges": "bytes" });
    for (const k of ["content-length", "content-range"]) { const v = res.headers.get(k); if (v) h.set(k, v); }
    return new Response(res.body, { status: res.status, headers: h });
  }
  if (m === "POST" && path === "/v1/view") {
    if (sess.role !== "student") throw new HttpError(403, "Student only");
    const b = await body(req);
    await addViewSeconds(db, sess.sid!, Number(b.seconds), now);
    return json(await studentStatus(db, sess.sid!, settings, now));
  }
  if (m === "POST" && path === "/v1/progress") {
    if (sess.role !== "student") throw new HttpError(403, "Student only");
    const b = await body(req);
    const epId = str(b.episode_id, "episode_id", 60);
    const ep = await one<{ story_json: string | null; status: string }>(db, "SELECT story_json,status FROM episodes WHERE id=?", epId);
    if (!ep?.story_json || ep.status !== "approved") throw new HttpError(404, "Episode not found");
    let gained = 0; let score: number | undefined; let total: number | undefined;
    if (b.kind === "read") {
      if (await award(db, sess.cid!, sess.sid!, "read", POINTS.read, epId, now)) gained = POINTS.read;
    } else if (b.kind === "quiz") {
      const quiz = (JSON.parse(ep.story_json) as StoryJson).quiz;
      if (!Array.isArray(b.answers) || b.answers.length !== quiz.length) throw new HttpError(400, "Answer every question");
      score = quiz.filter((q, i) => b.answers[i] === q.answer).length; total = quiz.length;
      if (await award(db, sess.cid!, sess.sid!, "quiz", score * POINTS.quizPerCorrect, epId, now)) gained = score * POINTS.quizPerCorrect;
    } else throw new HttpError(400, "kind must be read or quiz");
    return json({ gained, score, total, status: await studentStatus(db, sess.sid!, settings, now) });
  }

  // ---- StoryVerse Literature Mode: predict, discuss, vote, write ----
  if (m === "POST" && path === "/v1/responses") {
    if (sess.role !== "student") throw new HttpError(403, "Student only");
    const b = await body(req);
    const epId = str(b.episode_id, "episode_id", 60);
    const ep = await one<{ story_json: string | null; status: string }>(db, "SELECT story_json,status FROM episodes WHERE id=?", epId);
    if (!ep?.story_json || ep.status !== "approved") throw new HttpError(404, "Episode not found");
    const lit = (JSON.parse(ep.story_json) as StoryJson).literature;
    const kind = String(b.kind);
    let key = ""; let text = typeof b.text === "string" ? b.text.trim() : "";
    if (kind === "predict") {
      if (text.length < 3 || text.length > 400) throw new HttpError(400, "Write 3 to 400 characters");
    } else if (kind === "discuss") {
      const i = Number(b.key);
      if (!Number.isInteger(i) || !lit?.motivations?.[i]) throw new HttpError(400, "Unknown question");
      if (text.length < 3 || text.length > 400) throw new HttpError(400, "Write 3 to 400 characters");
      key = String(i);
    } else if (kind === "vote") {
      const i = Number(b.choice);
      if (!Number.isInteger(i) || !lit?.endings?.[i]) throw new HttpError(400, "Unknown ending");
      key = "vote"; text = String(i);
    } else if (kind === "write") {
      if (text.length < 20 || text.length > 1500) throw new HttpError(400, "Write 20 to 1500 characters");
    } else throw new HttpError(400, "Unknown activity");
    await exec(db,
      `INSERT INTO responses(id,episode_id,class_id,student_id,kind,key,text,created) VALUES(?,?,?,?,?,?,?,?)
       ON CONFLICT(episode_id,student_id,kind,key) DO UPDATE SET text=excluded.text, created=excluded.created`,
      uid("rs"), epId, sess.cid, sess.sid, kind, key, text, now);
    const pts = POINTS[kind as "predict" | "discuss" | "vote" | "write"];
    const gained = (await award(db, sess.cid!, sess.sid!, "lit_" + kind, pts, `${epId}:${key}`, now)) ? pts : 0;
    return json({ gained, status: await studentStatus(db, sess.sid!, settings, now) });
  }
  if (m === "GET" && (mm = path.match(/^\/v1\/episodes\/([\w-]+)\/activity$/))) {
    const epId = mm[1];
    const isT = sess.role === "teacher";
    const mine = isT ? [] : await many<{ id: string; kind: string; key: string; text: string }>(db,
      "SELECT id,kind,key,text FROM responses WHERE episode_id=? AND student_id=?", epId, sess.sid);
    const voted = isT || mine.some((r) => r.kind === "vote");
    const tally = voted ? await many<{ choice: string; c: number }>(db,
      `SELECT text AS choice, COUNT(*) c FROM responses WHERE episode_id=? AND kind='vote' ${isT ? "" : "AND class_id=?"} GROUP BY text`,
      ...(isT ? [epId] : [epId, sess.cid])) : [];
    // Classmates' discussion is shown only for questions you have answered yourself, first names only, teacher can hide posts.
    const answeredKeys = new Set(mine.filter((r) => r.kind === "discuss").map((r) => r.key));
    const posts = (await many<{ id: string; key: string; text: string; name: string; hidden: number }>(db,
      `SELECT r.id, r.key, r.text, r.hidden, s.name FROM responses r JOIN students s ON s.id=r.student_id
       WHERE r.episode_id=? AND r.kind='discuss' ${isT ? "" : "AND r.hidden=0 AND r.class_id=? AND r.student_id<>?"} ORDER BY r.created DESC LIMIT 60`,
      ...(isT ? [epId] : [epId, sess.cid, sess.sid])))
      .filter((r) => isT || answeredKeys.has(r.key))
      .map((r) => ({ id: r.id, key: r.key, text: r.text, name: isT ? r.name : r.name.split(/\s+/)[0], hidden: r.hidden === 1 }));
    const writing = isT ? await many(db,
      `SELECT r.id, r.text, r.kind, s.name FROM responses r JOIN students s ON s.id=r.student_id WHERE r.episode_id=? AND r.kind IN ('write','predict') ORDER BY r.created DESC LIMIT 100`, epId) : [];
    return json({ mine: mine.map((r) => ({ kind: r.kind, key: r.key, text: r.text })), tally, posts, writing });
  }
  if (m === "POST" && (mm = path.match(/^\/v1\/responses\/([\w-]+)\/hide$/))) {
    teacher();
    const b = await body(req).catch(() => ({ hidden: true }));
    await exec(db, "UPDATE responses SET hidden=? WHERE id=?", b.hidden === false ? 0 : 1, mm[1]);
    return json({ ok: true });
  }

  // ---- teacher: classes ----
  if (m === "POST" && path === "/v1/classes") {
    teacher();
    const b = await body(req);
    const id = uid("cl"); const code = code6();
    const form = b.form === undefined ? 0 : Number(b.form);
    if (!Number.isInteger(form) || form < 0 || form > 5) throw new HttpError(400, "form must be 1-5");
    await exec(db, "INSERT INTO classes(id,code,name,form) VALUES(?,?,?,?)", id, code, str(b.name, "name", 60), form);
    return json({ id, code }, 201);
  }
  if (m === "GET" && path === "/v1/classes") {
    teacher();
    const rows = await many<{ id: string; code: string; name: string; tier_lock: number }>(db, "SELECT * FROM classes ORDER BY name");
    const out = [];
    for (const c of rows) {
      const cp = await classPoints(db, c.id);
      out.push({ ...c, points: cp, tier: unlockedTier(cp, settings, c.tier_lock), tier_name: TIERS[unlockedTier(cp, settings, c.tier_lock) - 1] });
    }
    return json({ classes: out });
  }
  if (m === "GET" && (mm = path.match(/^\/v1\/classes\/([\w-]+)$/))) {
    teacher();
    return json({ students: await roster(db, mm[1]), points: await classPoints(db, mm[1]) });
  }
  if (m === "PUT" && (mm = path.match(/^\/v1\/classes\/([\w-]+)$/))) {
    teacher();
    const b = await body(req);
    if (b.tier_lock !== undefined) {
      if (!Number.isInteger(b.tier_lock) || b.tier_lock < 1 || b.tier_lock > 4) throw new HttpError(400, "tier_lock must be 1-4");
      await exec(db, "UPDATE classes SET tier_lock=? WHERE id=?", b.tier_lock, mm[1]);
    }
    if (b.form !== undefined) {
      if (!Number.isInteger(b.form) || b.form < 0 || b.form > 5) throw new HttpError(400, "form must be 0-5");
      await exec(db, "UPDATE classes SET form=? WHERE id=?", b.form, mm[1]);
    }
    return json({ ok: true });
  }
  if (m === "POST" && path === "/v1/points") {
    teacher();
    const b = await body(req);
    const st = await one<{ class_id: string }>(db, "SELECT class_id FROM students WHERE id=?", str(b.student_id, "student_id", 60));
    if (!st) throw new HttpError(404, "Student not found");
    if (!Number.isInteger(b.points) || Math.abs(b.points) > 100) throw new HttpError(400, "points must be an integer between -100 and 100");
    await exec(db, "INSERT INTO behaviour(id,class_id,student_id,kind,points,ref,day,ts) VALUES(?,?,?,?,?,?,?,?)",
      uid("bh"), st.class_id, b.student_id, b.points >= 0 ? "teacher" : "penalty", b.points, uid("r"), new Date(now + 8 * 3600e3).toISOString().slice(0, 10), now);
    return json({ ok: true });
  }
  if (m === "PUT" && (mm = path.match(/^\/v1\/students\/([\w-]+)\/allowance$/))) {
    teacher();
    const b = await body(req);
    const v = b.minutes === null ? null : Number(b.minutes);
    if (v !== null && (!Number.isInteger(v) || v < 0 || v > 240)) throw new HttpError(400, "minutes must be 0-240 or null");
    await exec(db, "UPDATE students SET allowance_override_min=? WHERE id=?", v, mm[1]);
    return json({ ok: true });
  }

  // ---- teacher: content ----
  if (m === "POST" && path === "/v1/novels") {
    teacher();
    const b = await body(req);
    const form = b.form === undefined ? 0 : Number(b.form);
    const classMin = b.class_minutes === undefined ? 40 : Number(b.class_minutes);
    const matMin = b.material_minutes === undefined ? 15 : Number(b.material_minutes);
    if (!Number.isInteger(form) || form < 0 || form > 5) throw new HttpError(400, "Form must be 1 to 5");
    if (!Number.isInteger(classMin) || classMin < 10 || classMin > 180) throw new HttpError(400, "Class length must be 10 to 180 minutes");
    if (!Number.isInteger(matMin) || matMin < 5 || matMin > 60) throw new HttpError(400, "Material length must be 5 to 60 minutes");
    if (matMin > classMin) throw new HttpError(400, "The material cannot be longer than the class");
    const id = uid("nv");
    await exec(db, "INSERT INTO novels(id,title,topic,level,synopsis,form,class_minutes,material_minutes,created) VALUES(?,?,?,?,?,?,?,?,?)",
      id, str(b.title, "title", 120), str(b.topic, "topic", 300), typeof b.level === "string" && b.level ? b.level.slice(0, 80) : levelLabel(form),
      typeof b.synopsis === "string" ? b.synopsis.slice(0, 1000) : null, form, classMin, matMin, now);
    return json({ id }, 201);
  }
  if (m === "PUT" && (mm = path.match(/^\/v1\/novels\/([\w-]+)$/))) {
    teacher();
    const b = await body(req);
    const cur = await one<{ form: number; class_minutes: number; material_minutes: number; topic: string; title: string }>(db, "SELECT * FROM novels WHERE id=?", mm[1]);
    if (!cur) throw new HttpError(404, "Novel not found");
    const form = b.form === undefined ? cur.form : Number(b.form);
    const classMin = b.class_minutes === undefined ? cur.class_minutes : Number(b.class_minutes);
    const matMin = b.material_minutes === undefined ? cur.material_minutes : Number(b.material_minutes);
    if (!Number.isInteger(form) || form < 0 || form > 5) throw new HttpError(400, "Form must be 1 to 5");
    if (!Number.isInteger(classMin) || classMin < 10 || classMin > 180) throw new HttpError(400, "Class length must be 10 to 180 minutes");
    if (!Number.isInteger(matMin) || matMin < 5 || matMin > 60 || matMin > classMin) throw new HttpError(400, "Material length must be 5 to 60 minutes and fit the class");
    await exec(db, "UPDATE novels SET topic=?, form=?, class_minutes=?, material_minutes=?, level=? WHERE id=?",
      typeof b.topic === "string" && b.topic.trim() ? b.topic.trim().slice(0, 300) : cur.topic, form, classMin, matMin, levelLabel(form), mm[1]);
    return json({ ok: true });
  }
  if (m === "POST" && (mm = path.match(/^\/v1\/novels\/([\w-]+)\/references$/))) {
    teacher();
    const b = await body(req);
    if (!(await one(db, "SELECT 1 x FROM novels WHERE id=?", mm[1]))) throw new HttpError(404, "Novel not found");
    const text = typeof b.text === "string" ? b.text.trim() : "";
    if (text.length < 50) throw new HttpError(400, "Paste or open at least a few sentences of reference text");
    const count = await one<{ n: number }>(db, "SELECT COUNT(*) n FROM refs WHERE novel_id=?", mm[1]);
    if ((count?.n ?? 0) >= 10) throw new HttpError(400, "Up to 10 reference items per novel. Remove one first.");
    const id = uid("rf");
    await exec(db, "INSERT INTO refs(id,novel_id,title,text,created) VALUES(?,?,?,?,?)", id, mm[1], str(b.title ?? "Reference", "title", 120), text.slice(0, 60000), now);
    return json({ id }, 201);
  }
  if (m === "GET" && (mm = path.match(/^\/v1\/novels\/([\w-]+)\/references$/))) {
    teacher();
    return json({ references: await many(db, "SELECT id,title,LENGTH(text) AS chars FROM refs WHERE novel_id=? ORDER BY created", mm[1]) });
  }
  if ((m === "DELETE" || m === "POST") && (mm = path.match(/^\/v1\/references\/([\w-]+)(?:\/delete)?$/))) {
    teacher();
    await exec(db, "DELETE FROM refs WHERE id=?", mm[1]);
    return json({ ok: true });
  }
  if (m === "GET" && path === "/v1/novels") {
    teacher();
    const novels = await many(db, "SELECT * FROM novels ORDER BY created DESC");
    const eps = await many(db, "SELECT id,novel_id,n,title,status,(story_json IS NOT NULL) AS has_story FROM episodes ORDER BY novel_id,n");
    const assets = await many(db, "SELECT episode_id,kind,COUNT(*) c FROM assets GROUP BY episode_id,kind");
    return json({ novels, episodes: eps, assets });
  }
  if (m === "POST" && (mm = path.match(/^\/v1\/novels\/([\w-]+)\/episodes$/))) {
    teacher();
    const nv = await one(db, "SELECT 1 x FROM novels WHERE id=?", mm[1]);
    if (!nv) throw new HttpError(404, "Novel not found");
    const last = await one<{ n: number | null }>(db, "SELECT MAX(n) n FROM episodes WHERE novel_id=?", mm[1]);
    const n = (last?.n ?? 0) + 1; const id = uid("ep");
    await exec(db, "INSERT INTO episodes(id,novel_id,n,title,created) VALUES(?,?,?,?,?)", id, mm[1], n, `Episode ${n}`, now);
    return json({ id, n }, 201);
  }
  if (m === "POST" && (mm = path.match(/^\/v1\/episodes\/([\w-]+)\/story$/))) {
    teacher(); await expireStale(db, now);
    const b = req.headers.get("content-length") === "0" ? {} : await body(req).catch(() => ({}));
    const pn = Number((b as any).panels);
    return json(await generateStory(ctx, mm[1], pn >= 3 && pn <= 10 ? pn : undefined));
  }
  if (m === "POST" && (mm = path.match(/^\/v1\/episodes\/([\w-]+)\/approve$/))) {
    teacher();
    const b = await body(req).catch(() => ({ approved: true }));
    const n = await exec(db, "UPDATE episodes SET status=? WHERE id=? AND story_json IS NOT NULL", b.approved === false ? "draft" : "approved", mm[1]);
    if (n !== 1) throw new HttpError(409, "Generate the story first");
    return json({ ok: true });
  }
  if (m === "POST" && (mm = path.match(/^\/v1\/episodes\/([\w-]+)\/(comic|voice)\/(\d+)$/))) {
    teacher(); await expireStale(db, now);
    const ord = Number(mm[3]);
    return json(mm[2] === "comic" ? await generateComicPanel(ctx, mm[1], ord) : await generateVoicePanel(ctx, mm[1], ord));
  }
  if (m === "POST" && (mm = path.match(/^\/v1\/episodes\/([\w-]+)\/video\/(\d+)$/))) {
    teacher(); await expireStale(db, now);
    const b = await body(req);
    return json(await startVideo(ctx, mm[1], Number(mm[2]), Number(b.seconds ?? 4), Number(b.approved_cost_rm ?? 0), settings));
  }
  if (m === "GET" && (mm = path.match(/^\/v1\/video\/([\w-]+)$/))) {
    teacher();
    return json(await pollVideo(ctx, mm[1]));
  }

  // ---- teacher: keys entered on the phone ----
  if (m === "GET" && path === "/v1/admin/keys") { teacher(); return json({ keys: await secretStatus(ctx) }); }
  if (m === "PUT" && path === "/v1/admin/keys") {
    teacher();
    const b = await body(req);
    const name = parseSecretName(b.name);
    const value = typeof b.value === "string" ? b.value.trim() : "";
    if (value.length < 3 || value.length > 4000) throw new HttpError(400, "That value looks empty or too long");
    if (name === "GEMINI_API_KEY" && !(await testGeminiKey(ctx, value))) {
      throw new HttpError(400, "Gemini did not accept this key. Check you copied all of it.", { code: "bad_key" });
    }
    await putSecret(db, ctx.env.SESSION_SECRET, name, value, now);
    return json({ ok: true, keys: await secretStatus(ctx) });
  }
  if (m === "POST" && path === "/v1/admin/keys/clear") {
    teacher();
    await clearSecret(db, parseSecretName((await body(req)).name));
    return json({ ok: true, keys: await secretStatus(ctx) });
  }
  if (m === "POST" && path === "/v1/admin/drive/start") { teacher(); return json(await driveDeviceStart(ctx)); }
  if (m === "POST" && path === "/v1/admin/drive/poll") {
    teacher();
    return json({ status: await driveDevicePoll(ctx, str((await body(req)).device_code, "device_code", 400)) });
  }

  // ---- teacher: AI Command Centre ----
  if (m === "GET" && path === "/v1/admin/budget") { teacher(); return json(await summary(db, now)); }
  if (m === "GET" && path === "/v1/admin/ledger") { teacher(); return json({ entries: await recent(db) }); }
  if (m === "GET" && path === "/v1/admin/settings") { teacher(); return json(settings); }
  if (m === "PUT" && path === "/v1/admin/settings") { teacher(); await setSettings(db, await body(req)); return json(await getSettings(db)); }
  if (m === "GET" && path === "/v1/admin/pricing") { teacher(); await seedPricing(db); return json({ prices: await allPrices(db) }); }
  if (m === "PUT" && path === "/v1/admin/pricing") {
    teacher();
    const b = await body(req);
    const n = await exec(db,
      `UPDATE pricing SET in_usd_per_mtok=?, out_usd_per_mtok=?, usd_per_item=?, usd_per_second=?, version=?, verified=? WHERE model=?`,
      b.in_usd_per_mtok ?? null, b.out_usd_per_mtok ?? null, b.usd_per_item ?? null, b.usd_per_second ?? null, str(b.version ?? "v2", "version", 20), b.verified ? 1 : 0, str(b.model, "model", 80));
    if (n !== 1) throw new HttpError(404, "Unknown model");
    return json({ ok: true });
  }
  if (m === "POST" && path === "/v1/admin/emergency") {
    teacher();
    const b = await body(req);
    await setSettings(db, { emergency_stop: b.on === true });
    return json({ emergency_stop: b.on === true });
  }
  throw new HttpError(404, "Not found");
}
