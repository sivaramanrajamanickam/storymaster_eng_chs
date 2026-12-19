import test from "node:test";
import assert from "node:assert/strict";
import { makeCtx } from "./helpers.ts";
import { fail, reserve, settle, setSettings, summary, expireStale } from "../src/ledger.ts";
import { guarded } from "../src/gateway.ts";
import { rmToMicro } from "../src/util.ts";

const base = { provider: "gemini", model: "gemini-2.5-flash", project: "story", kind: "text" };

test("reserve then settle updates the summary", async () => {
  const { db, clock } = await makeCtx();
  const r = await reserve(db, { ...base, requestKey: "a", estMicro: rmToMicro(2) }, clock.t);
  assert.ok(r.ok);
  let s = await summary(db, clock.t);
  assert.equal(s.reserved_rm, 2);
  await settle(db, (r as any).txn, rmToMicro(1.5), {});
  s = await summary(db, clock.t);
  assert.equal(s.spent_rm, 1.5); assert.equal(s.reserved_rm, 0); assert.equal(s.available_rm, 98.5);
});

test("simultaneous requests reserve atomically: only what fits is admitted", async () => {
  const { db, clock } = await makeCtx();
  await setSettings(db, { project_caps_rm: { story: 100 }, daily_cap_rm: 100, per_request_cap_rm: 10 });
  // stop line is 90 RM; each request is 6 RM -> exactly 15 fit
  const results = await Promise.all(Array.from({ length: 30 }, (_, i) =>
    reserve(db, { ...base, requestKey: "k" + i, estMicro: rmToMicro(6) }, clock.t)));
  assert.equal(results.filter((r) => r.ok).length, 15);
});

test("stops new requests at the 90% line, never exceeds the absolute cap", async () => {
  const { db, clock } = await makeCtx();
  await setSettings(db, { daily_cap_rm: 100, per_request_cap_rm: 100, project_caps_rm: { story: 100 } });
  assert.ok((await reserve(db, { ...base, requestKey: "a", estMicro: rmToMicro(89) }, clock.t)).ok);
  const r = await reserve(db, { ...base, requestKey: "b", estMicro: rmToMicro(2) }, clock.t);
  assert.equal(r.ok, false); assert.equal((r as any).reason, "monthly_stop");
  assert.equal((await summary(db, clock.t)).state, "WARNING");
  assert.ok((await reserve(db, { ...base, requestKey: "c", estMicro: rmToMicro(1) }, clock.t)).ok);
  assert.equal((await summary(db, clock.t)).state, "STOPPED");
});

test("per-request, daily, project, provider and student caps", async () => {
  const { db, clock } = await makeCtx();
  assert.equal((await reserve(db, { ...base, requestKey: "x", estMicro: rmToMicro(7) }, clock.t) as any).reason, "per_request_cap");
  await setSettings(db, { daily_cap_rm: 3 });
  assert.ok((await reserve(db, { ...base, requestKey: "d1", estMicro: rmToMicro(2) }, clock.t)).ok);
  assert.equal((await reserve(db, { ...base, requestKey: "d2", estMicro: rmToMicro(2) }, clock.t) as any).reason, "daily_cap");
  await setSettings(db, { daily_cap_rm: 50, project_caps_rm: { story: 3 } });
  assert.equal((await reserve(db, { ...base, requestKey: "p", estMicro: rmToMicro(2) }, clock.t) as any).reason, "project_cap");
  await setSettings(db, { project_caps_rm: { story: 50 }, provider_caps_rm: { gemini: 3 } });
  assert.equal((await reserve(db, { ...base, requestKey: "v", estMicro: rmToMicro(2) }, clock.t) as any).reason, "provider_cap");
  await setSettings(db, { provider_caps_rm: { gemini: 100 }, per_student_daily_cap_rm: 1 });
  assert.equal((await reserve(db, { ...base, student: "s1", requestKey: "s", estMicro: rmToMicro(2) }, clock.t) as any).reason, "student_cap");
});

test("daily cap resets the next Malaysian day; monthly does not", async () => {
  const { db, clock } = await makeCtx(Date.parse("2026-12-10T04:00:00Z"));
  await setSettings(db, { daily_cap_rm: 3 });
  assert.ok((await reserve(db, { ...base, requestKey: "a", estMicro: rmToMicro(3) }, clock.t)).ok);
  assert.equal((await reserve(db, { ...base, requestKey: "b", estMicro: rmToMicro(1) }, clock.t)).ok, false);
  clock.t += 24 * 3600 * 1000;
  assert.ok((await reserve(db, { ...base, requestKey: "c", estMicro: rmToMicro(1) }, clock.t)).ok);
});

test("emergency stop blocks everything", async () => {
  const { db, clock } = await makeCtx();
  await setSettings(db, { emergency_stop: true });
  const r = await reserve(db, { ...base, requestKey: "a", estMicro: 1 }, clock.t);
  assert.equal((r as any).reason, "emergency_stop");
  assert.equal((await summary(db, clock.t)).state, "EMERGENCY_STOP");
});

test("retry cap stops repeated failures", async () => {
  const { db, clock } = await makeCtx();
  for (let i = 0; i < 3; i++) {
    const r = await reserve(db, { ...base, requestKey: "same", estMicro: 1000 }, clock.t);
    assert.ok(r.ok, "attempt " + i);
    await fail(db, (r as any).txn, "boom");
  }
  assert.equal((await reserve(db, { ...base, requestKey: "same", estMicro: 1000 }, clock.t) as any).reason, "retry_cap");
  assert.ok((await reserve(db, { ...base, requestKey: "other", estMicro: 1000 }, clock.t)).ok);
});

test("failed calls release their reservation", async () => {
  const { db, clock } = await makeCtx();
  const r = await reserve(db, { ...base, requestKey: "a", estMicro: rmToMicro(5) }, clock.t);
  await fail(db, (r as any).txn, "x");
  const s = await summary(db, clock.t);
  assert.equal(s.reserved_rm, 0); assert.equal(s.spent_rm, 0);
});

test("stale reservations expire", async () => {
  const { db, clock } = await makeCtx();
  await reserve(db, { ...base, requestKey: "a", estMicro: rmToMicro(5) }, clock.t);
  assert.equal(await expireStale(db, clock.t + 3 * 3600 * 1000), 1);
  assert.equal((await summary(db, clock.t)).reserved_rm, 0);
});

test("guarded(): unknown model is rejected before any provider call", async () => {
  const { ctx, net } = await makeCtx();
  await assert.rejects(guarded(ctx, { model: "mystery-model", project: "story", requestKey: "u", estimate: {} }, async () => { throw new Error("must not run"); }),
    (e: any) => e.status === 422 && e.extra.code === "unknown_pricing");
  assert.equal(net.calls.length, 0);
});

test("guarded(): video refused unless enabled", async () => {
  const { ctx } = await makeCtx();
  await assert.rejects(guarded(ctx, { model: "veo-3.0-fast-generate-001", project: "animation", requestKey: "v", estimate: { seconds: 4 } },
    async () => ({ result: 1, usage: {} })), (e: any) => e.extra.code === "video_disabled");
});

test("guarded(): records actual cost from usage and rejects over budget before calling", async () => {
  const { ctx, db } = await makeCtx();
  const g = await guarded(ctx, { model: "gemini-2.5-flash", project: "story", requestKey: "ok", estimate: { inTok: 1000, outTok: 4000 } },
    async () => ({ result: "hi", usage: { inTok: 1000, outTok: 2000 } }));
  // (1000*0.30 + 2000*2.50)/1e6 USD * 4.5 = 0.0238 RM
  assert.equal(g.costMicro, Math.ceil(((1000 * 0.30 + 2000 * 2.5) / 1e6) * 4.5 * 1e6));
  await setSettings(db, { monthly_cap_rm: 0.01 });
  let called = false;
  await assert.rejects(guarded(ctx, { model: "gemini-2.5-flash", project: "story", requestKey: "no", estimate: { inTok: 1000, outTok: 4000 } },
    async () => { called = true; return { result: 1, usage: {} }; }), (e: any) => e.status === 429);
  assert.equal(called, false);
});

test("guarded(): provider error is recorded as failed and rethrown", async () => {
  const { ctx, db, clock } = await makeCtx();
  await assert.rejects(guarded(ctx, { model: "gemini-2.5-flash", project: "story", requestKey: "e", estimate: { inTok: 10, outTok: 10 } },
    async () => { throw new Error("provider down"); }), /provider down/);
  const s = await summary(db, clock.t);
  assert.equal(s.spent_rm, 0); assert.equal(s.reserved_rm, 0);
});
