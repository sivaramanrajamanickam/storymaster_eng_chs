import { type Ctx } from "./gateway.ts";
import { HttpError, b64decode } from "./util.ts";

const BASE = "https://generativelanguage.googleapis.com/v1beta";

async function call(ctx: Ctx, path: string, body?: unknown): Promise<any> {
  const res = await ctx.fetch(`${BASE}/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": ctx.env.GEMINI_API_KEY },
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

export async function genImage(ctx: Ctx, model: string, prompt: string): Promise<{ bytes: Uint8Array; mime: string }> {
  const d = await call(ctx, `models/${model}:generateContent`, {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { responseModalities: ["IMAGE"] },
  });
  const parts = d?.candidates?.[0]?.content?.parts ?? [];
  const img = parts.find((p: any) => p.inlineData?.data || p.inline_data?.data);
  const inl = img?.inlineData ?? img?.inline_data;
  if (!inl?.data) throw new HttpError(502, "Gemini returned no image (possibly blocked by safety filters)", { code: "empty" });
  return { bytes: b64decode(inl.data), mime: inl.mimeType ?? inl.mime_type ?? "image/png" };
}

/** Gemini TTS returns raw 24 kHz mono 16-bit PCM; wrap it as a WAV file players understand. */
export function pcmToWav(pcm: Uint8Array, rate = 24000): Uint8Array {
  const wav = new Uint8Array(44 + pcm.length);
  const v = new DataView(wav.buffer);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) wav[o + i] = s.charCodeAt(i); };
  w(0, "RIFF"); v.setUint32(4, 36 + pcm.length, true); w(8, "WAVE"); w(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  w(36, "data"); v.setUint32(40, pcm.length, true); wav.set(pcm, 44);
  return wav;
}

export async function genTts(ctx: Ctx, model: string, text: string, voice: string)
  : Promise<{ wav: Uint8Array; seconds: number; inTok: number; outTok: number }> {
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
  const pcm = b64decode(inl.data);
  const u = d.usageMetadata ?? {};
  return {
    wav: pcmToWav(pcm), seconds: pcm.length / (24000 * 2),
    inTok: u.promptTokenCount ?? 0, outTok: u.candidatesTokenCount ?? Math.ceil((pcm.length / 48000) * 25),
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
  const res = await ctx.fetch(uri, { headers: { "x-goog-api-key": ctx.env.GEMINI_API_KEY } });
  if (!res.ok) throw new HttpError(502, `Video download failed ${res.status}`, { code: "provider_error" });
  return new Uint8Array(await res.arrayBuffer());
}
