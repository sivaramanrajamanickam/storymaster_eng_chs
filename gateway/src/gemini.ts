import { type Ctx } from "./gateway.ts";
import { getSecret } from "./secrets.ts";
import { HttpError, b64encode } from "./util.ts";

const BASE = "https://generativelanguage.googleapis.com/v1beta";

async function key(ctx: Ctx): Promise<string> {
  const k = await getSecret(ctx, "GEMINI_API_KEY");
  if (!k) throw new HttpError(503, "No Gemini API key yet. Add it in Teacher > Settings.", { code: "no_key" });
  return k;
}

/** Cheap, free call used to check a pasted key before saving it. */
export async function testGeminiKey(ctx: Ctx, apiKey: string): Promise<boolean> {
  const res = await ctx.fetch(`${BASE}/models?pageSize=1`, { headers: { "x-goog-api-key": apiKey } });
  return res.ok;
}

async function call(ctx: Ctx, path: string, body?: unknown): Promise<any> {
  const res = await ctx.fetch(`${BASE}/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": await key(ctx) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new HttpError(502, `Gemini error ${res.status}: ${text.slice(0, 300)}`, { code: "provider_error" });
  try { return JSON.parse(text); } catch { throw new HttpError(502, "Gemini returned non-JSON", { code: "provider_error" }); }
}

export interface TextResult { text: string; inTok: number; outTok: number }

export async function genText(ctx: Ctx, model: string, system: string, prompt: string, maxOut: number, json: boolean): Promise<TextResult> {
  const d = await call(ctx, `models/${model}:generateContent`, {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { maxOutputTokens: maxOut, temperature: 0.8, ...(json ? { responseMimeType: "application/json" } : {}) },
  });
  const parts = d?.candidates?.[0]?.content?.parts ?? [];
  const text = parts.map((p: any) => p.text ?? "").join("");
  if (!text) throw new HttpError(502, "Gemini returned no text (possibly blocked by safety filters)", { code: "empty" });
  const u = d.usageMetadata ?? {};
  return { text, inTok: u.promptTokenCount ?? 0, outTok: (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0) };
}

/** Pictures and voices stay base64 all the way to Drive: decoding megabytes in JS would exceed the free CPU limit. */
export async function genImage(ctx: Ctx, model: string, prompt: string): Promise<{ b64: string; mime: string }> {
  const d = await call(ctx, `models/${model}:generateContent`, {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { responseModalities: ["IMAGE"] },
  });
  const parts = d?.candidates?.[0]?.content?.parts ?? [];
  const img = parts.find((p: any) => p.inlineData?.data || p.inline_data?.data);
  const inl = img?.inlineData ?? img?.inline_data;
  if (!inl?.data) throw new HttpError(502, "Gemini returned no image (possibly blocked by safety filters)", { code: "empty" });
  return { b64: inl.data as string, mime: inl.mimeType ?? inl.mime_type ?? "image/png" };
}

/**
 * Gemini TTS returns raw 24 kHz mono 16-bit PCM (base64). A WAV needs a 44-byte header; we add a 2-byte JUNK
 * chunk so the header is 54 bytes (a multiple of 3) and can be base64-concatenated with the PCM untouched.
 */
export function wavHeaderB64(pcmBytes: number, rate = 24000): string {
  const h = new Uint8Array(54);
  const v = new DataView(h.buffer);
  const w = (o: number, t: string) => { for (let i = 0; i < t.length; i++) h[o + i] = t.charCodeAt(i); };
  w(0, "RIFF"); v.setUint32(4, 46 + pcmBytes, true); w(8, "WAVE");
  w(12, "JUNK"); v.setUint32(16, 2, true);               // 2 bytes of padding payload at 20..21
  w(22, "fmt "); v.setUint32(26, 16, true); v.setUint16(30, 1, true); v.setUint16(32, 1, true);
  v.setUint32(34, rate, true); v.setUint32(38, rate * 2, true); v.setUint16(42, 2, true); v.setUint16(44, 16, true);
  w(46, "data"); v.setUint32(50, pcmBytes, true);
  return b64encode(h);
}

export function b64ByteLength(b64: string): number {
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

export async function genTts(ctx: Ctx, model: string, text: string, voice: string)
  : Promise<{ wavB64: string; seconds: number; inTok: number; outTok: number }> {
  const d = await call(ctx, `models/${model}:generateContent`, {
    contents: [{ parts: [{ text }] }],
    generationConfig: {
      responseModalities: ["AUDIO"],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } },
    },
  });
  const part = d?.candidates?.[0]?.content?.parts?.find((p: any) => p.inlineData?.data || p.inline_data?.data);
  const inl = part?.inlineData ?? part?.inline_data;
  if (!inl?.data) throw new HttpError(502, "Gemini returned no audio", { code: "empty" });
  const pcmB64 = inl.data as string;
  const n = b64ByteLength(pcmB64);
  if (pcmB64.length % 4 !== 0) throw new HttpError(502, "Gemini returned malformed audio", { code: "bad_output" });
  const u = d.usageMetadata ?? {};
  return {
    wavB64: wavHeaderB64(n) + pcmB64, seconds: n / (24000 * 2),
    inTok: u.promptTokenCount ?? 0, outTok: u.candidatesTokenCount ?? Math.ceil((n / 48000) * 25),
  };
}

export async function veoStart(ctx: Ctx, model: string, prompt: string, seconds: number): Promise<string> {
  const d = await call(ctx, `models/${model}:predictLongRunning`, {
    instances: [{ prompt }], parameters: { durationSeconds: seconds, aspectRatio: "16:9" },
  });
  if (!d?.name) throw new HttpError(502, "Veo did not return an operation name", { code: "provider_error" });
  return d.name as string;
}

export async function veoPoll(ctx: Ctx, opName: string): Promise<{ done: boolean; uri?: string; error?: string }> {
  const d = await call(ctx, opName);
  if (!d.done) return { done: false };
  if (d.error) return { done: true, error: String(d.error.message ?? "Veo failed") };
  const uri = d.response?.generateVideoResponse?.generatedSamples?.[0]?.video?.uri
    ?? d.response?.generatedVideos?.[0]?.video?.uri;
  if (!uri) return { done: true, error: "Veo finished without a video (possibly blocked by safety filters)" };
  return { done: true, uri };
}

export async function downloadWithKey(ctx: Ctx, uri: string): Promise<Uint8Array> {
  const res = await ctx.fetch(uri, { headers: { "x-goog-api-key": await key(ctx) } });
  if (!res.ok) throw new HttpError(502, `Video download failed ${res.status}`, { code: "provider_error" });
  return new Uint8Array(await res.arrayBuffer());
}
