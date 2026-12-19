import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import type { DB, Stmt } from "../src/db.ts";
import type { Ctx, Env } from "../src/gateway.ts";
import { seedPricing } from "../src/pricing.ts";

export function makeDb(): DB {
  const raw = new DatabaseSync(":memory:");
  raw.exec(readFileSync(new URL("../schema.sql", import.meta.url), "utf8"));
  const mk = (sql: string, params: unknown[]): Stmt => ({
    bind: (...v) => mk(sql, v),
    async run() { const r = raw.prepare(sql).run(...(params as any[])); return { meta: { changes: Number(r.changes) } }; },
    async first<T>() { return (raw.prepare(sql).get(...(params as any[])) as T) ?? null; },
    async all<T>() { return { results: raw.prepare(sql).all(...(params as any[])) as T[] }; },
  });
  return { prepare: (sql: string) => mk(sql, []) };
}

export const env: Env = {
  DB: undefined as unknown as DB, ADMIN_TOKEN: "teacher-pass", SESSION_SECRET: "s3cret",
  GEMINI_API_KEY: "gk", GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "cs", GOOGLE_REFRESH_TOKEN: "rt",
};

export interface FakeNet { calls: string[]; bodies: string[]; keys: string[]; fetch: typeof fetch; drive: Map<string, { mime: string; bytes: Uint8Array }>; failGemini: boolean; deviceApproved?: boolean }

const STORY = {
  title: "The Lost Kite", summary: "Mei finds a kite. She learns to share.",
  paragraphs: [1, 2, 3, 4, 5].map((i) => ({ en: `Paragraph ${i} about a kite.`, zh: `第${i}段` })),
  vocabulary: [{ word: "kite", pinyin: "fēngzheng", zh: "风筝", meaning: "a toy that flies" }],
  quiz: [{ q: "What did Mei find?", options: ["A kite", "A cat"], answer: 0 }, { q: "Who shares?", options: ["Mei", "Nobody"], answer: 0 }],
  literature: {
    predict: { question: "What will Mei do next?" },
    motivations: [{ character: "Mei", question: "Why did Mei share her kite?" }, { character: "Ali", question: "Why was Ali sad?" }],
    endings: [{ title: "Share", text: "Mei shares." }, { title: "Keep", text: "Mei keeps it." }, { title: "Swap", text: "They swap." }],
    writing_prompt: "Write about a time you shared.",
  },
  bible_update: { characters: [{ name: "Mei", traits: "kind, curious" }], places: ["the park"], facts: ["Mei owns a red kite"] },
  panels: [1, 2, 3].map((i) => ({ caption: `c${i}`, narration: `Narration ${i}.`, zh_caption: `图${i}`, image_prompt: `scene ${i}` })),
};

export function fakeNet(): FakeNet {
  const net: FakeNet = { calls: [], bodies: [], keys: [], drive: new Map(), failGemini: false, fetch: undefined as unknown as typeof fetch };
  let n = 0;
  net.fetch = (async (input: any, init?: any) => {
    const url = String(input);
    net.calls.push(url);
    if (url.includes(":generateContent") && !url.includes("-image:") && !url.includes("-tts:")) net.bodies.push(String(init?.body ?? ""));
    const J = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://oauth2.googleapis.com/device/code")) return J({ device_code: "dev123", user_code: "ABCD-EFGH", verification_url: "https://www.google.com/device", interval: 5 });
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      const b = String(init?.body ?? "");
      if (b.includes("device_code")) return net.deviceApproved ? J({ access_token: "at", refresh_token: "refresh-from-device" }) : J({ error: "authorization_pending" }, 428);
      return J({ access_token: "at", expires_in: 3600 });
    }
    if (url.includes("generativelanguage.googleapis.com")) {
      const k = String((init?.headers ?? {})["x-goog-api-key"] ?? "");
      net.keys.push(k);
      if (url.includes("/models?pageSize")) return k === "bad-key" ? J({ error: "API key not valid" }, 400) : J({ models: [] });
      if (net.failGemini) return J({ error: "boom" }, 500);
      if (url.includes("-image:")) return J({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: btoa("PNGDATA") } }] } }] });
      if (url.includes("-tts:")) return J({ candidates: [{ content: { parts: [{ inlineData: { data: btoa("x".repeat(48000)) } }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 25 } });
      if (url.includes("predictLongRunning")) return J({ name: "operations/op1" });
      if (url.includes("operations/op1")) return J({ done: true, response: { generateVideoResponse: { generatedSamples: [{ video: { uri: "https://generativelanguage.googleapis.com/v1beta/files/v1:download" } }] } } });
      if (url.includes("files/v1:download")) return new Response(new Uint8Array([1, 2, 3]));
      return J({ candidates: [{ content: { parts: [{ text: JSON.stringify(STORY) }] } }], usageMetadata: { promptTokenCount: 500, candidatesTokenCount: 1500 } });
    }
    if (url.startsWith("https://www.googleapis.com/upload/drive")) {
      const id = "file" + ++n;
      const buf = new Uint8Array(await new Response(init.body as BodyInit).arrayBuffer());
      // Real Drive stores only the media part of the multipart body: strip header part and closing boundary.
      const txt = new TextDecoder("latin1").decode(buf);
      const first = txt.indexOf("\r\n\r\n") + 4, second = txt.indexOf("\r\n\r\n", first) + 4;
      const last = txt.lastIndexOf("\r\n--");
      let media = buf.slice(second, last);
      if (txt.slice(0, second).includes("Content-Transfer-Encoding: base64")) media = new Uint8Array(Buffer.from(new TextDecoder().decode(media), "base64"));
      net.drive.set(id, { mime: "x", bytes: media });
      return J({ id });
    }
    if (url.startsWith("https://www.googleapis.com/drive/v3/files?")) return J({ id: "folder" + ++n });
    if (url.includes("/drive/v3/files/") && url.includes("alt=media")) {
      const id = decodeURIComponent(url.split("/files/")[1].split("?")[0]);
      const f = net.drive.get(id);
      return f ? new Response(f.bytes as BodyInit, { status: 200, headers: { "content-length": String(f.bytes.length) } }) : new Response("no", { status: 404 });
    }
    return J({ error: "unexpected " + url }, 500);
  }) as typeof fetch;
  return net;
}

export async function makeCtx(now = Date.parse("2026-12-10T04:00:00Z")) {
  const db = makeDb();
  await seedPricing(db);
  const net = fakeNet();
  const clock = { t: now };
  const ctx: Ctx = { env: { ...env, DB: db }, db, fetch: net.fetch, now: () => clock.t };
  return { ctx, db, net, clock };
}
