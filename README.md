# StoryMaster

AI story / novel literature teaching app for English classes (Form 1 to 5) with a Mandarin reading guide.
One repo: `app/` (Android, Kotlin + Compose), `gateway/` (backend on Cloudflare Workers + D1, free tier).

## How it works
- The teacher sets **topic, form, class length and material length** (and optional reference text) on the phone. The gateway writes one episode of a novel, then draws comic pictures and records voices.
- Four tiers per episode: **1 Story, 2 Comic, 3 Comic + Voice, 4 Animation** (animation is built on the phone from the comic and voice, so it costs nothing; Veo video is optional, off by default, and needs an exact cost approval per clip).
- The **whole class** unlocks tiers together from collective behaviour points (attendance, reading, quizzes, Literature Mode, teacher awards). Each student's daily viewing minutes also depend on their own points. The teacher can cap the tier and override minutes.
- **StoryVerse Literature Mode** (Discuss tab): predict what happens next, discuss character motivations, vote on alternative endings, write a short response. The class's winning ending and a running "story world" (characters, places, facts) are fed into the next episode.
- **AI Command Centre**: every AI request goes through one gateway: price lookup (unknown model rejected), estimate, atomic budget reservation, call, reconcile, ledger. Monthly, daily, per-request, per-project, per-provider, per-student caps; stop at 90%; retry cap; emergency stop; video disabled until switched on.
- All content (story JSON, pictures, voices) is stored in the teacher's Google Drive, folder per novel and episode.
- API keys are typed on the teacher's phone (Settings), tested, then stored encrypted on the server. Students never see keys.

## Setup (once, about 20 minutes)
1. **Cloudflare** (free): create an account, create an API token with *Edit Cloudflare Workers* and *D1 Edit* permissions, note the Account ID, and open *Workers & Pages* once so a `workers.dev` subdomain exists.
2. In this GitHub repo add **Actions secrets**: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `STORYMASTER_ADMIN_PASSWORD` (the teacher password) and `STORYMASTER_SESSION_SECRET` (any long random text).
3. Actions > **Deploy gateway to Cloudflare** > Run workflow. The log ends with your gateway address (`https://storymaster-gateway.<you>.workers.dev`).
4. Actions > **Build APK and test gateway**: download the `storymaster-apk` artifact and install it. Optional: add an Actions *variable* `GATEWAY_URL` so the app is pre-filled.
5. Open the app > Teacher > enter the gateway address and password > **Settings**: paste the **Gemini API key** (free key from aistudio.google.com/apikey), then connect **Google Drive** (create an OAuth client of type "TVs and Limited Input devices" in Google Cloud Console, paste its ID and secret, press Connect and enter the code at google.com/device).
6. Settings > check the spending rules. Prices in the gateway are placeholders until you verify them against Google's pricing page (web dashboard at the gateway address, "Spending rules").
7. Create a class (set its Form), give students the join code, then **New lesson**.

## Development
- Gateway: `cd gateway && npm install && npm test` (26 tests: ledger, caps, atomic reservations, class rules, Literature Mode, keys, Drive sign-in).
- App: built by GitHub Actions (`./gradlew :app:assembleRelease`). Unit tests: `./gradlew :app:testDebugUnitTest`.

## Known limits
- Never run against live Gemini / Google Drive / Cloudflare yet (no keys in the build environment): provider request shapes follow the public docs but need a first real test. Model names and prices are configurable in `gateway/src/pricing.ts` and the dashboard.
- Cloudflare's free plan allows about 10 ms of CPU per request. The gateway avoids heavy CPU (pictures and voices stay base64 all the way to Drive), but if you see "exceeded CPU" errors the $5 Workers plan removes the limit.
- Reference material: plain text or `.txt` files only (no PDF yet).
