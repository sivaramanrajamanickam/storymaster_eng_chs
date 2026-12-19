# StoryMaster gateway (AI Command Centre)

Cloudflare Worker + D1. See the repo README for setup. Key files:
- `src/gateway.ts` the single choke point for every provider call (`guarded`)
- `src/ledger.ts` atomic budget reservation (one SQL statement), caps, emergency stop, summary
- `src/pipeline.ts` story, comic, voice, Veo; story world and voted-ending continuity
- `src/app.ts` HTTP routes; `src/dashboard.ts` web dashboard at `/`
- `schema.sql` database; `scripts/deploy.sh` one-command deploy
