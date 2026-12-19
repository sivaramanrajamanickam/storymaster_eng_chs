import test from "node:test";
import assert from "node:assert/strict";
import { handle } from "../src/app.ts";
import { makeCtx } from "./helpers.ts";
import { allowanceMinutes, unlockedTier } from "../src/classes.ts";
import { DEFAULT_SETTINGS } from "../src/ledger.ts";
import { resetDriveTokenCache } from "../src/drive.ts";

async function setup() {
  resetDriveTokenCache();
  const h = await makeCtx();
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    const res = await handle(new Request("https://gw.test" + path, {
      method, headers: { ...(token ? { authorization: "Bearer " + token } : {}), "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }), h.ctx);
    const ct = res.headers.get("content-type") ?? "";
    return { status: res.status, data: ct.includes("json") ? await res.json() as any : null, res };
  };
  const t = (await call("POST", "/v1/teacher/login", undefined, { password: "teacher-pass" })).data.token as string;
  return { ...h, call, t };
}

test("pure rules: tier unlock and viewing allowance", () => {
  assert.equal(unlockedTier(0, DEFAULT_SETTINGS, 4), 1);
  assert.equal(unlockedTier(100, DEFAULT_SETTINGS, 4), 2);
  assert.equal(unlockedTier(599, DEFAULT_SETTINGS, 4), 3);
  assert.equal(unlockedTier(5000, DEFAULT_SETTINGS, 4), 4);
  assert.equal(unlockedTier(5000, DEFAULT_SETTINGS, 2), 2, "teacher lock caps the tier");
  assert.equal(allowanceMinutes(0, null, DEFAULT_SETTINGS), 20);
  assert.equal(allowanceMinutes(50, null, DEFAULT_SETTINGS), 30);
  assert.equal(allowanceMinutes(5000, null, DEFAULT_SETTINGS), 60);
  assert.equal(allowanceMinutes(0, 5, DEFAULT_SETTINGS), 5, "teacher override wins");
});

test("auth: wrong password, missing token, student cannot use teacher routes", async () => {
  const s = await setup();
  assert.equal((await s.call("POST", "/v1/teacher/login", undefined, { password: "nope" })).status, 401);
  assert.equal((await s.call("GET", "/v1/admin/budget")).status, 401);
  const cls = (await s.call("POST", "/v1/classes", s.t, { name: "1 Bestari" })).data;
  const j = (await s.call("POST", "/v1/join", undefined, { code: cls.code.toLowerCase(), name: "Mei" })).data;
  assert.equal((await s.call("GET", "/v1/admin/budget", j.token)).status, 403);
  assert.equal((await s.call("POST", "/v1/join", undefined, { code: "ZZZZZZ", name: "X" })).status, 404);
  assert.equal((await s.call("GET", "/v1/me", j.token + "x")).status, 401);
});

test("full flow: story -> comic -> voice -> approve -> student unlocks tiers by class behaviour", async () => {
  const s = await setup();
  const nv = (await s.call("POST", "/v1/novels", s.t, { title: "Mei and the Kite", topic: "Sharing and kindness", level: "Form 1" })).data;
  const ep = (await s.call("POST", `/v1/novels/${nv.id}/episodes`, s.t)).data;
  const story = await s.call("POST", `/v1/episodes/${ep.id}/story`, s.t, {});
  assert.equal(story.status, 200, JSON.stringify(story.data));
  assert.ok(story.data.cost_rm > 0);
  for (let i = 0; i < 3; i++) {
    assert.equal((await s.call("POST", `/v1/episodes/${ep.id}/comic/${i}`, s.t)).status, 200);
    assert.equal((await s.call("POST", `/v1/episodes/${ep.id}/voice/${i}`, s.t)).status, 200);
  }
  assert.equal((await s.call("POST", `/v1/episodes/${ep.id}/approve`, s.t, {})).status, 200);

  const cls = (await s.call("POST", "/v1/classes", s.t, { name: "1 Bestari" })).data;
  const mei = (await s.call("POST", "/v1/join", undefined, { code: cls.code, name: "Mei" })).data;
  const me0 = (await s.call("GET", "/v1/me", mei.token)).data;
  assert.equal(me0.tier, 1); assert.equal(me0.points, 2, "attendance point"); assert.equal(me0.next_tier_at, 100);

  // students only see approved episodes, quiz has no answers, no tier-2 assets yet
  const lib = (await s.call("GET", "/v1/library", mei.token)).data;
  assert.equal(lib.episodes.length, 1);
  const e1 = (await s.call("GET", `/v1/episodes/${ep.id}`, mei.token)).data;
  assert.equal(e1.unlocked_tier, 1); assert.equal(e1.assets.length, 0);
  assert.equal("answer" in e1.story.quiz[0], false);
  const teacherView = (await s.call("GET", `/v1/episodes/${ep.id}`, s.t)).data;
  assert.equal(teacherView.assets.length, 6);

  // locked media is refused; get an asset id from the teacher view
  const img = teacherView.assets.find((a: any) => a.kind === "image");
  assert.equal((await s.call("GET", `/v1/media/${img.id}`, mei.token)).status, 403);

  // read + quiz awards once only
  const r1 = (await s.call("POST", "/v1/progress", mei.token, { episode_id: ep.id, kind: "read" })).data;
  assert.equal(r1.gained, 5);
  assert.equal((await s.call("POST", "/v1/progress", mei.token, { episode_id: ep.id, kind: "read" })).data.gained, 0);
  const q = (await s.call("POST", "/v1/progress", mei.token, { episode_id: ep.id, kind: "quiz", answers: [0, 0] })).data;
  assert.equal(q.score, 2); assert.equal(q.gained, 4);
  assert.equal((await s.call("POST", "/v1/progress", mei.token, { episode_id: ep.id, kind: "quiz", answers: [0] })).status, 400);

  // teacher awards push the CLASS over 100 -> tier 2 for everyone in the class
  const ali = (await s.call("POST", "/v1/join", undefined, { code: cls.code, name: "Ali" })).data;
  await s.call("POST", "/v1/points", s.t, { student_id: ali.student_id, points: 90 });
  const aliMe = (await s.call("GET", "/v1/me", ali.token)).data;
  assert.equal(aliMe.tier, 2);
  const meiMe = (await s.call("GET", "/v1/me", mei.token)).data;
  assert.equal(meiMe.tier, 2, "collective unlock");
  const dl = await s.call("GET", `/v1/media/${img.id}`, mei.token);
  assert.equal(dl.status, 200);
  assert.equal(new TextDecoder().decode(await dl.res.arrayBuffer()), "PNGDATA");
  // voice (tier 3) still locked
  const aud = teacherView.assets.find((a: any) => a.kind === "audio");
  assert.equal((await s.call("GET", `/v1/media/${aud.id}`, mei.token)).status, 403);
  // teacher lock caps tiers even with many points
  await s.call("POST", "/v1/points", s.t, { student_id: ali.student_id, points: 100 });
  await s.call("POST", "/v1/points", s.t, { student_id: ali.student_id, points: 100 });
  await s.call("POST", "/v1/points", s.t, { student_id: ali.student_id, points: 100 });
  assert.equal((await s.call("GET", "/v1/me", mei.token)).data.tier, 3);
  await s.call("PUT", `/v1/classes/${cls.id}`, s.t, { tier_lock: 2 });
  assert.equal((await s.call("GET", "/v1/me", mei.token)).data.tier, 2);

  // everything went through the ledger and the budget dashboard shows it
  const b = (await s.call("GET", "/v1/admin/budget", s.t)).data;
  assert.ok(b.spent_rm > 0 && b.spent_rm < 1);
  assert.ok(b.by_project_rm.story > 0 && b.by_project_rm.comic > 0 && b.by_project_rm.voice > 0);
  const led = (await s.call("GET", "/v1/admin/ledger", s.t)).data.entries;
  assert.equal(led.length, 7);
  assert.ok(led.every((e: any) => e.status === "settled"));
});

test("viewing time: heartbeat consumes the daily allowance, then media is refused", async () => {
  const s = await setup();
  const cls = (await s.call("POST", "/v1/classes", s.t, { name: "C" })).data;
  const mei = (await s.call("POST", "/v1/join", undefined, { code: cls.code, name: "Mei" })).data;
  await s.call("PUT", `/v1/students/${mei.student_id}/allowance`, s.t, { minutes: 1 });
  let me = (await s.call("POST", "/v1/view", mei.token, { seconds: 45 })).data;
  assert.equal(me.remaining_seconds, 15);
  me = (await s.call("POST", "/v1/view", mei.token, { seconds: 45 })).data;
  assert.equal(me.remaining_seconds, 0);
  assert.equal((await s.call("POST", "/v1/view", mei.token, { seconds: 9999 })).status, 400);
  // next Malaysian day resets
  s.clock.t += 24 * 3600 * 1000;
  me = (await s.call("GET", "/v1/me", mei.token)).data;
  assert.equal(me.remaining_seconds, 60);
});

test("emergency stop and budget enforcement are reflected in API", async () => {
  const s = await setup();
  const nv = (await s.call("POST", "/v1/novels", s.t, { title: "T", topic: "x", level: "F1" })).data;
  const ep = (await s.call("POST", `/v1/novels/${nv.id}/episodes`, s.t)).data;
  await s.call("POST", "/v1/admin/emergency", s.t, { on: true });
  const r = await s.call("POST", `/v1/episodes/${ep.id}/story`, s.t, {});
  assert.equal(r.status, 429); assert.equal(r.data.code, "emergency_stop");
  assert.equal(s.net.calls.filter((c) => c.includes("generativelanguage")).length, 0, "no provider call while stopped");
  await s.call("POST", "/v1/admin/emergency", s.t, { on: false });
  s.net.failGemini = true;
  assert.equal((await s.call("POST", `/v1/episodes/${ep.id}/story`, s.t, {})).status, 502);
  const b = (await s.call("GET", "/v1/admin/budget", s.t)).data;
  assert.equal(b.spent_rm, 0);
});

test("video needs the switch AND an explicit approved cost", async () => {
  const s = await setup();
  const nv = (await s.call("POST", "/v1/novels", s.t, { title: "T", topic: "x", level: "F1" })).data;
  const ep = (await s.call("POST", `/v1/novels/${nv.id}/episodes`, s.t)).data;
  await s.call("POST", `/v1/episodes/${ep.id}/story`, s.t, {});
  let r = await s.call("POST", `/v1/episodes/${ep.id}/video/0`, s.t, { seconds: 4, approved_cost_rm: 99 });
  assert.equal(r.data.code, "video_disabled");
  await s.call("PUT", "/v1/admin/settings", s.t, { video_enabled: true });
  r = await s.call("POST", `/v1/episodes/${ep.id}/video/0`, s.t, { seconds: 4 });
  assert.equal(r.data.code, "approval_required"); assert.equal(r.data.quote_rm, 2.7);
  r = await s.call("POST", `/v1/episodes/${ep.id}/video/0`, s.t, { seconds: 4, approved_cost_rm: 2.7 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const p = await s.call("GET", `/v1/video/${r.data.op_id}`, s.t);
  assert.equal(p.data.done, true);
  const view = (await s.call("GET", `/v1/episodes/${ep.id}`, s.t)).data;
  assert.ok(view.assets.some((a: any) => a.kind === "video" && a.tier === 4));
});

test("unknown settings and bad pricing are rejected", async () => {
  const s = await setup();
  assert.equal((await s.call("PUT", "/v1/admin/settings", s.t, { hax: 1 })).status, 400);
  assert.equal((await s.call("PUT", "/v1/admin/settings", s.t, { monthly_cap_rm: "100" })).status, 400);
  assert.equal((await s.call("PUT", "/v1/admin/pricing", s.t, { model: "nope" })).status, 404);
});

test("Literature Mode: predict, discuss, vote, write; points once; class tally; classmates' posts gated", async () => {
  const s = await setup();
  const nv = (await s.call("POST", "/v1/novels", s.t, { title: "Mei and the Kite", topic: "Sharing", level: "Form 1" })).data;
  const ep = (await s.call("POST", `/v1/novels/${nv.id}/episodes`, s.t)).data;
  await s.call("POST", `/v1/episodes/${ep.id}/story`, s.t, {});
  const view = (await s.call("GET", `/v1/episodes/${ep.id}`, s.t)).data;
  assert.equal(view.story.literature.endings.length, 3);
  assert.equal("bible_update" in view.story, false, "story world notes never reach the app");
  // not visible to students until approved
  const cls = (await s.call("POST", "/v1/classes", s.t, { name: "C" })).data;
  const mei = (await s.call("POST", "/v1/join", undefined, { code: cls.code, name: "Mei Ling" })).data;
  const ali = (await s.call("POST", "/v1/join", undefined, { code: cls.code, name: "Ali" })).data;
  assert.equal((await s.call("POST", "/v1/responses", mei.token, { episode_id: ep.id, kind: "predict", text: "She shares" })).status, 404);
  await s.call("POST", `/v1/episodes/${ep.id}/approve`, s.t, {});
  const post = (b: any, tok = mei.token) => s.call("POST", "/v1/responses", tok, { episode_id: ep.id, ...b });

  let r = await post({ kind: "predict", text: "She will share her kite." });
  assert.equal(r.data.gained, 2);
  assert.equal((await post({ kind: "predict", text: "Changed my mind, she keeps it." })).data.gained, 0, "points once");
  assert.equal((await post({ kind: "predict", text: "x" })).status, 400);
  assert.equal((await post({ kind: "discuss", key: 0, text: "Because she is kind." })).data.gained, 3);
  assert.equal((await post({ kind: "discuss", key: 9, text: "Because" })).status, 400);
  assert.equal((await post({ kind: "vote", choice: 5 })).status, 400);
  assert.equal((await post({ kind: "vote", choice: 1 })).data.gained, 1);
  assert.equal((await post({ kind: "write", text: "short" })).status, 400);
  assert.equal((await post({ kind: "write", text: "Once I shared my lunch with a friend at school." })).data.gained, 5);
  assert.equal((await post({ kind: "cheat", text: "hello" })).status, 400);

  // Ali has not voted or discussed yet: sees no tally and no classmate posts
  let act = (await s.call("GET", `/v1/episodes/${ep.id}/activity`, ali.token)).data;
  assert.deepEqual(act.tally, []); assert.deepEqual(act.posts, []);
  await post({ kind: "discuss", key: 0, text: "She wants friends." }, ali.token);
  await post({ kind: "vote", choice: 1 }, ali.token);
  act = (await s.call("GET", `/v1/episodes/${ep.id}/activity`, ali.token)).data;
  assert.deepEqual(act.tally, [{ choice: "1", c: 2 }]);
  assert.equal(act.posts.length, 1); assert.equal(act.posts[0].name, "Mei", "first name only");
  assert.equal(act.mine.length, 3);

  // teacher can hide a post; it disappears for students
  const tact = (await s.call("GET", `/v1/episodes/${ep.id}/activity`, s.t)).data;
  assert.equal(tact.posts.length, 2); assert.equal(tact.writing.length, 2);
  const meiPost = tact.posts.find((p: any) => p.name === "Mei Ling");
  await s.call("POST", `/v1/responses/${meiPost.id}/hide`, s.t, {});
  act = (await s.call("GET", `/v1/episodes/${ep.id}/activity`, ali.token)).data;
  assert.equal(act.posts.length, 0, "hidden post no longer shown to classmates");
  assert.equal((await s.call("POST", "/v1/responses/x/hide", mei.token, {})).status, 403);
});

test("StoryVerse world: the next episode continues from the class-voted ending and the story bible", async () => {
  const s = await setup();
  const nv = (await s.call("POST", "/v1/novels", s.t, { title: "Mei and the Kite", topic: "Sharing", level: "Form 1" })).data;
  const e1 = (await s.call("POST", `/v1/novels/${nv.id}/episodes`, s.t)).data;
  await s.call("POST", `/v1/episodes/${e1.id}/story`, s.t, {});
  await s.call("POST", `/v1/episodes/${e1.id}/approve`, s.t, {});
  const cls = (await s.call("POST", "/v1/classes", s.t, { name: "C" })).data;
  for (const [name, choice] of [["A", 2], ["B", 2], ["C", 0]] as const) {
    const j = (await s.call("POST", "/v1/join", undefined, { code: cls.code, name })).data;
    await s.call("POST", "/v1/responses", j.token, { episode_id: e1.id, kind: "vote", choice });
  }
  const e2 = (await s.call("POST", `/v1/novels/${nv.id}/episodes`, s.t)).data;
  const before = s.net.bodies.length;
  assert.equal((await s.call("POST", `/v1/episodes/${e2.id}/story`, s.t, {})).status, 200);
  const prompt = s.net.bodies[before];
  assert.ok(prompt.includes("Swap: They swap."), "winning ending (index 2) is in the next prompt");
  assert.ok(prompt.includes("Mei (kind, curious)") && prompt.includes("Mei owns a red kite"), "story world carried over");
  assert.ok(prompt.includes("Previous episode summary"));
});
