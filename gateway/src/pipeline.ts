import { exec, many, one } from "./db.ts";
import { downloadFile, ensureFolder, type FileData, uploadFile } from "./drive.ts";
import { getSecret } from "./secrets.ts";
import { downloadWithKey, genImage, genText, genTts, veoPoll, veoStart } from "./gemini.ts";
import { type Ctx, guarded, models } from "./gateway.ts";
import { estTokens } from "./pricing.ts";
import { HttpError, uid } from "./util.ts";

export interface StoryJson {
  title: string;
  summary: string;
  paragraphs: { en: string; zh: string }[];       // zh = Mandarin reading guide for the paragraph
  vocabulary: { word: string; pinyin: string; zh: string; meaning: string }[];
  quiz: { q: string; options: string[]; answer: number }[];
  panels: { caption: string; narration: string; image_prompt: string; zh_caption: string }[];
  literature: Literature;
}

/** StoryVerse Literature Mode activities for the episode (text only: no AI cost per student). */
export interface Literature {
  predict: { question: string };
  motivations: { character: string; question: string }[];
  endings: { title: string; text: string }[];
  writing_prompt: string;
}

/** The shared story world that carries across episodes so the novel stays consistent. */
export interface Bible { characters: { name: string; traits: string }[]; places: string[]; facts: string[] }
export const EMPTY_BIBLE: Bible = { characters: [], places: [], facts: [] };

export function mergeBible(old: Bible, upd: Partial<Bible> | undefined): Bible {
  const chars = new Map(old.characters.map((c) => [c.name.toLowerCase(), c]));
  for (const c of upd?.characters ?? []) if (c?.name) chars.set(String(c.name).toLowerCase(), { name: String(c.name).slice(0, 40), traits: String(c.traits ?? "").slice(0, 200) });
  const places = [...new Set([...old.places, ...(upd?.places ?? []).map((x) => String(x).slice(0, 80))])].slice(-30);
  const facts = [...old.facts, ...(upd?.facts ?? []).map((x) => String(x).slice(0, 200))].slice(-40);
  return { characters: [...chars.values()].slice(-20), places, facts };
}

const CEFR: Record<number, string> = { 1: "A2", 2: "A2+", 3: "B1", 4: "B1+", 5: "B2" };
export function levelLabel(form: number): string {
  return form >= 1 && form <= 5 ? `Form ${form} (CEFR ${CEFR[form]})` : "mixed ability (CEFR A2-B1)";
}

/** Turn "how long should the material take" into concrete story size. */
export function plan(materialMinutes: number) {
  const m = Math.min(Math.max(Math.round(materialMinutes) || 15, 5), 60);
  const words = Math.min(Math.max(m * 40, 200), 1400);
  return {
    words,
    paragraphs: Math.min(Math.max(Math.ceil(words / 110), 4), 12),
    panels: m <= 10 ? 4 : m <= 20 ? 6 : 8,
    maxOut: Math.min(3000 + words * 5, 12000),
  };
}

export const REF_CAP = 12000;
export function referenceBlock(refs: { title: string; text: string }[]): string {
  let left = REF_CAP; let out = "";
  for (const r of refs) {
    if (left <= 200) break;
    const t = r.text.slice(0, Math.min(6000, left));
    out += `--- ${r.title} ---\n${t}\n`;
    left -= t.length;
  }
  return out;
}

export const STORY_SYSTEM =
  "You are a children's literature author and an English teacher in a Malaysian school. " +
  "You write chapter-by-chapter novels that teach the English curriculum. Keep content safe for school, kind, and age-appropriate. " +
  "You give a Mandarin (Simplified Chinese) reading guide for students who learn English through Chinese. Reply with JSON only.";

export function storyPrompt(o: { topic: string; level: string; novelTitle: string; synopsis: string | null; n: number; previous: string | null; panels: number; bible?: Bible; chosenEnding?: string | null; words?: number; paragraphs?: number; classMinutes?: number; materialMinutes?: number; references?: string }): string {
  const b = o.bible;
  const world = b && (b.characters.length || b.facts.length)
    ? `Story world so far (keep consistent): characters ${b.characters.map((c) => `${c.name} (${c.traits})`).join("; ")}; places ${b.places.join(", ")}; facts ${b.facts.join(" | ")}.\n`
    : "";
  return `Write episode ${o.n} of the novel "${o.novelTitle}".
Curriculum topic: ${o.topic}
Student level: ${o.level}
${o.words ? `Length: about ${o.words} words of story in ${o.paragraphs ?? 6} paragraphs. The whole episode (reading, quiz and discussion) should take about ${o.materialMinutes} minutes inside a ${o.classMinutes}-minute lesson.\n` : ""}${o.references ? `Reference material provided by the teacher (take themes, vocabulary, characters or style from it; never copy long passages word for word):\n${o.references}\n` : ""}${o.synopsis ? `Novel synopsis: ${o.synopsis}\n` : ""}${o.previous ? `Previous episode summary: ${o.previous}\n` : "This is the first episode.\n"}${o.chosenEnding ? `The students voted for this ending to the previous episode, so continue from it: ${o.chosenEnding}\n` : ""}${world}
Return JSON with exactly these keys:
{"title": string, "summary": string (2 sentences, English),
 "paragraphs": [{"en": string, "zh": string}] (${o.paragraphs ?? 6} paragraphs of story at the student level; "zh" is a faithful Mandarin guide of that paragraph),
 "vocabulary": [{"word": string, "pinyin": string, "zh": string, "meaning": string}] (8 key words from the story with a simple English meaning),
 "quiz": [{"q": string, "options": [4 strings], "answer": number (0-3)}] (5 comprehension questions),
 "panels": [{"caption": string, "narration": string (1-2 spoken sentences), "zh_caption": string, "image_prompt": string}] (exactly ${o.panels} comic panels covering the story in order; image_prompt describes the scene in a consistent friendly cartoon style, no text in the image),
 "literature": {"predict": {"question": string (what do you think happens next?)},
   "motivations": [{"character": string, "question": string (why did this character act that way?)}] (2 items),
   "endings": [{"title": string, "text": string (2 sentences)}] (exactly 3 different alternative endings for this episode),
   "writing_prompt": string (a short writing task of 3-5 sentences at the student level)},
 "bible_update": {"characters": [{"name": string, "traits": string}], "places": [string], "facts": [string]} (new or changed story-world facts from this episode, brief)}`;
}

export function validateStory(raw: string, panels: number): { story: StoryJson; bibleUpdate: Partial<Bible> } {
  let d: any;
  try { d = JSON.parse(raw); } catch { throw new HttpError(502, "Story was not valid JSON", { code: "bad_output" }); }
  const bad = (m: string) => new HttpError(502, `Story JSON invalid: ${m}`, { code: "bad_output" });
  if (typeof d.title !== "string" || !d.title) throw bad("title");
  if (!Array.isArray(d.paragraphs) || d.paragraphs.length < 3 || d.paragraphs.some((p: any) => typeof p?.en !== "string" || typeof p?.zh !== "string")) throw bad("paragraphs");
  if (!Array.isArray(d.vocabulary) || d.vocabulary.some((v: any) => typeof v?.word !== "string")) throw bad("vocabulary");
  if (!Array.isArray(d.quiz) || d.quiz.some((q: any) => typeof q?.q !== "string" || !Array.isArray(q.options) || q.options.length < 2 || !Number.isInteger(q.answer) || q.answer < 0 || q.answer >= q.options.length)) throw bad("quiz");
  if (!Array.isArray(d.panels) || d.panels.length < 1 || d.panels.some((p: any) => typeof p?.image_prompt !== "string" || typeof p?.narration !== "string")) throw bad("panels");
  const lit = d.literature ?? {};
  const endings = Array.isArray(lit.endings) ? lit.endings.filter((e: any) => typeof e?.text === "string").slice(0, 4) : [];
  const literature: Literature = {
    predict: { question: String(lit.predict?.question ?? "What do you think happens next?") },
    motivations: (Array.isArray(lit.motivations) ? lit.motivations : []).filter((m: any) => typeof m?.question === "string").slice(0, 4)
      .map((m: any) => ({ character: String(m.character ?? ""), question: m.question })),
    endings: endings.map((e: any) => ({ title: String(e.title ?? ""), text: e.text })),
    writing_prompt: String(lit.writing_prompt ?? "Write 3 sentences about what you would do in this story."),
  };
  const story: StoryJson = {
    title: d.title, summary: String(d.summary ?? ""),
    paragraphs: d.paragraphs.map((p: any) => ({ en: p.en, zh: p.zh })),
    vocabulary: d.vocabulary.map((v: any) => ({ word: v.word, pinyin: String(v.pinyin ?? ""), zh: String(v.zh ?? ""), meaning: String(v.meaning ?? "") })),
    quiz: d.quiz.map((q: any) => ({ q: q.q, options: q.options.map(String), answer: q.answer })),
    panels: d.panels.slice(0, Math.max(panels, 1)).map((p: any) => ({
      caption: String(p.caption ?? ""), narration: p.narration, zh_caption: String(p.zh_caption ?? ""), image_prompt: p.image_prompt,
    })),
    literature,
  };
  return { story, bibleUpdate: (d.bible_update ?? {}) as Partial<Bible> };
}

async function episodeFolder(ctx: Ctx, episodeId: string): Promise<string> {
  const ep = await one<{ drive_folder: string | null; novel_id: string; n: number }>(ctx.db, "SELECT drive_folder,novel_id,n FROM episodes WHERE id=?", episodeId);
  if (!ep) throw new HttpError(404, "Episode not found");
  if (ep.drive_folder) return ep.drive_folder;
  const nov = await one<{ drive_folder: string | null; title: string }>(ctx.db, "SELECT drive_folder,title FROM novels WHERE id=?", ep.novel_id);
  if (!nov) throw new HttpError(404, "Novel not found");
  let nf = nov.drive_folder;
  if (!nf) {
    nf = await ensureFolder(ctx, `StoryMaster - ${nov.title}`, (await getSecret(ctx, "DRIVE_ROOT_FOLDER_ID")) || undefined);
    await exec(ctx.db, "UPDATE novels SET drive_folder=? WHERE id=?", nf, ep.novel_id);
  }
  const ef = await ensureFolder(ctx, `Episode ${String(ep.n).padStart(2, "0")}`, nf);
  await exec(ctx.db, "UPDATE episodes SET drive_folder=? WHERE id=?", ef, episodeId);
  return ef;
}

async function saveAsset(ctx: Ctx, episodeId: string, tier: number, kind: string, ord: number, name: string, mime: string, bytes: FileData, txn: string): Promise<string> {
  const folder = await episodeFolder(ctx, episodeId);
  const fileId = await uploadFile(ctx, name, mime, bytes, folder);
  await exec(ctx.db,
    `INSERT INTO assets(id,episode_id,tier,kind,ord,drive_file_id,mime,txn,created) VALUES(?,?,?,?,?,?,?,?,?)
     ON CONFLICT(episode_id,kind,ord) DO UPDATE SET drive_file_id=excluded.drive_file_id, mime=excluded.mime, txn=excluded.txn, created=excluded.created`,
    uid("as"), episodeId, tier, kind, ord, fileId, mime, txn, ctx.now());
  return fileId;
}

export async function generateStory(ctx: Ctx, episodeId: string, panelsOverride?: number) {
  const ep = await one<{ id: string; novel_id: string; n: number }>(ctx.db, "SELECT id,novel_id,n FROM episodes WHERE id=?", episodeId);
  if (!ep) throw new HttpError(404, "Episode not found");
  const nov = await one<{ title: string; topic: string; level: string; synopsis: string | null; form: number; class_minutes: number; material_minutes: number }>(ctx.db, "SELECT title,topic,level,synopsis,form,class_minutes,material_minutes FROM novels WHERE id=?", ep.novel_id);
  if (!nov) throw new HttpError(404, "Novel not found");
  const prev = await one<{ story_json: string | null }>(ctx.db, "SELECT story_json FROM episodes WHERE novel_id=? AND n=?", ep.novel_id, ep.n - 1);
  let previous: string | null = null;
  try { previous = prev?.story_json ? (JSON.parse(prev.story_json) as StoryJson).summary : null; } catch { /* ignore */ }
  const novRow = await one<{ bible: string | null }>(ctx.db, "SELECT bible FROM novels WHERE id=?", ep.novel_id);
  let bible: Bible = EMPTY_BIBLE;
  try { if (novRow?.bible) bible = JSON.parse(novRow.bible) as Bible; } catch { /* start fresh */ }
  const chosenEnding = await topEnding(ctx, ep.novel_id, ep.n - 1);
  const pl = plan(nov.material_minutes);
  const panels = panelsOverride ?? pl.panels;
  const refs = await many<{ title: string; text: string }>(ctx.db, "SELECT title,text FROM refs WHERE novel_id=? ORDER BY created", ep.novel_id);
  const level = nov.form >= 1 ? levelLabel(nov.form) : nov.level;
  const prompt = storyPrompt({
    topic: nov.topic, level, novelTitle: nov.title, synopsis: nov.synopsis, n: ep.n, previous, panels, bible, chosenEnding,
    words: pl.words, paragraphs: pl.paragraphs, classMinutes: nov.class_minutes, materialMinutes: nov.material_minutes, references: referenceBlock(refs),
  });
  const MAX_OUT = pl.maxOut;
  const { text, txn, costMicro } = await guarded(ctx,
    { model: models(ctx.env).text, project: "story", requestKey: `story:${episodeId}`, estimate: { inTok: estTokens(STORY_SYSTEM + prompt), outTok: MAX_OUT } },
    async () => {
      const r = await genText(ctx, models(ctx.env).text, STORY_SYSTEM, prompt, MAX_OUT, true);
      return { result: r, usage: { inTok: r.inTok, outTok: r.outTok } };
    }).then((g) => ({ text: g.result, txn: g.txn, costMicro: g.costMicro }));
  const { story, bibleUpdate } = validateStory(text.text, panels); // invalid output is rejected; the call is already billed in the ledger
  await exec(ctx.db, "UPDATE episodes SET story_json=?, title=?, status='draft' WHERE id=?", JSON.stringify(story), story.title, episodeId);
  await exec(ctx.db, "UPDATE novels SET bible=? WHERE id=?", JSON.stringify(mergeBible(bible, bibleUpdate)), ep.novel_id);
  await saveAsset(ctx, episodeId, 1, "story", 0, "story.json", "application/json", new TextEncoder().encode(JSON.stringify(story, null, 2)), txn);
  return { story, txn, cost_rm: costMicro / 1e6 };
}

/** The ending the students voted for most in the previous episode (all classes together), or null. */
export async function topEnding(ctx: Ctx, novelId: string, n: number): Promise<string | null> {
  if (n < 1) return null;
  const prev = await one<{ id: string; story_json: string | null }>(ctx.db, "SELECT id,story_json FROM episodes WHERE novel_id=? AND n=?", novelId, n);
  if (!prev?.story_json) return null;
  let endings: Literature["endings"] = [];
  try { endings = (JSON.parse(prev.story_json) as StoryJson).literature?.endings ?? []; } catch { return null; }
  if (!endings.length) return null;
  const rows = await many<{ text: string; c: number }>(ctx.db, "SELECT text, COUNT(*) c FROM responses WHERE episode_id=? AND kind='vote' AND hidden=0 GROUP BY text ORDER BY c DESC, text ASC LIMIT 1", prev.id);
  if (!rows.length) return null; // nobody voted: let the author continue freely
  const e = endings[Number(rows[0].text)];
  return e ? `${e.title}: ${e.text}` : null;
}

async function loadStory(ctx: Ctx, episodeId: string): Promise<StoryJson> {
  const r = await one<{ story_json: string | null }>(ctx.db, "SELECT story_json FROM episodes WHERE id=?", episodeId);
  if (!r?.story_json) throw new HttpError(409, "Generate the story first");
  return JSON.parse(r.story_json) as StoryJson;
}

export const COMIC_STYLE = "Friendly colourful cartoon comic panel for school students, clean lines, consistent characters, no text or letters in the image. ";

export async function generateComicPanel(ctx: Ctx, episodeId: string, ord: number) {
  const story = await loadStory(ctx, episodeId);
  const panel = story.panels[ord];
  if (!panel) throw new HttpError(404, "No such panel");
  const prompt = COMIC_STYLE + panel.image_prompt;
  const g = await guarded(ctx,
    { model: models(ctx.env).image, project: "comic", requestKey: `comic:${episodeId}:${ord}`, estimate: { items: 1 } },
    async () => ({ result: await genImage(ctx, models(ctx.env).image, prompt), usage: { items: 1 } }));
  const ext = g.result.mime.includes("jpeg") ? "jpg" : "png";
  await saveAsset(ctx, episodeId, 2, "image", ord, `panel-${ord + 1}.${ext}`, g.result.mime, { b64: g.result.b64 }, g.txn);
  return { ord, txn: g.txn, cost_rm: g.costMicro / 1e6 };
}

export async function generateVoicePanel(ctx: Ctx, episodeId: string, ord: number, voice = "Kore") {
  const story = await loadStory(ctx, episodeId);
  const panel = story.panels[ord];
  if (!panel) throw new HttpError(404, "No such panel");
  const text = panel.narration;
  const g = await guarded(ctx,
    { model: models(ctx.env).tts, project: "voice", requestKey: `voice:${episodeId}:${ord}`, estimate: { inTok: estTokens(text), outTok: Math.ceil(text.length / 14) * 25 + 100 } },
    async () => {
      const r = await genTts(ctx, models(ctx.env).tts, text, voice);
      return { result: r, usage: { inTok: r.inTok, outTok: r.outTok } };
    });
  await saveAsset(ctx, episodeId, 3, "audio", ord, `panel-${ord + 1}.wav`, "audio/wav", { b64: g.result.wavB64 }, g.txn);
  return { ord, txn: g.txn, seconds: g.result.seconds, cost_rm: g.costMicro / 1e6 };
}

/** Optional AI video (Veo). Needs the video switch ON and the teacher to confirm the exact cost. */
export async function startVideo(ctx: Ctx, episodeId: string, ord: number, seconds: number, approvedCostRm: number, settings: { usd_myr: number }) {
  const story = await loadStory(ctx, episodeId);
  const panel = story.panels[ord];
  if (!panel) throw new HttpError(404, "No such panel");
  if (!(seconds >= 2 && seconds <= 8)) throw new HttpError(400, "Video length must be 2-8 seconds");
  const m = models(ctx.env).video;
  const price = await one<{ usd_per_second: number }>(ctx.db, "SELECT usd_per_second FROM pricing WHERE model=?", m);
  if (!price) throw new HttpError(422, `No pricing configured for model "${m}".`, { code: "unknown_pricing" });
  const quoteRm = Math.ceil(price.usd_per_second * seconds * settings.usd_myr * 100) / 100;
  if (!(approvedCostRm >= quoteRm)) {
    throw new HttpError(409, `Explicit approval needed: this video costs about RM${quoteRm.toFixed(2)}. Resend with approved_cost_rm >= ${quoteRm.toFixed(2)}.`, { code: "approval_required", quote_rm: quoteRm });
  }
  const prompt = COMIC_STYLE.replace("comic panel", "animated scene") + panel.image_prompt;
  const g = await guarded(ctx,
    { model: m, project: "animation", requestKey: `video:${episodeId}:${ord}`, estimate: { seconds } },
    async () => ({ result: await veoStart(ctx, m, prompt, seconds), usage: { seconds } }));
  const id = uid("vo");
  await exec(ctx.db, "INSERT INTO video_ops(id,episode_id,ord,op_name,txn,seconds,done) VALUES(?,?,?,?,?,?,0)", id, episodeId, ord, g.result, g.txn, seconds);
  return { op_id: id, txn: g.txn, cost_rm: g.costMicro / 1e6 };
}

export async function pollVideo(ctx: Ctx, opId: string) {
  const op = await one<{ id: string; episode_id: string; ord: number; op_name: string; txn: string; done: number }>(ctx.db, "SELECT * FROM video_ops WHERE id=?", opId);
  if (!op) throw new HttpError(404, "Video job not found");
  if (op.done) return { done: true };
  const r = await veoPoll(ctx, op.op_name);
  if (!r.done) return { done: false };
  await exec(ctx.db, "UPDATE video_ops SET done=1 WHERE id=?", opId);
  if (r.error) return { done: true, error: r.error };
  const bytes = await downloadWithKey(ctx, r.uri!);
  await saveAsset(ctx, op.episode_id, 4, "video", op.ord, `scene-${op.ord + 1}.mp4`, "video/mp4", bytes, op.txn);
  return { done: true };
}

export async function listAssets(ctx: Ctx, episodeId: string, maxTier: number) {
  return many<{ id: string; tier: number; kind: string; ord: number; mime: string }>(ctx.db,
    "SELECT id,tier,kind,ord,mime FROM assets WHERE episode_id=? AND tier<=? AND kind<>'story' ORDER BY tier,kind,ord", episodeId, maxTier);
}

export { downloadFile };
