#!/usr/bin/env bash
# One-command deploy used by the GitHub workflow (also runnable by hand with CLOUDFLARE_* set).
set -euo pipefail
cd "$(dirname "$0")/.."

: "${CLOUDFLARE_API_TOKEN:?Set CLOUDFLARE_API_TOKEN}"
: "${ADMIN_TOKEN:?Set STORYMASTER_ADMIN_PASSWORD (the teacher password)}"
: "${SESSION_SECRET:?Set STORYMASTER_SESSION_SECRET (any long random text)}"

DB_ID=$(npx wrangler d1 list --json | node -e 'const l=JSON.parse(require("fs").readFileSync(0,"utf8"));const d=l.find(x=>x.name==="storymaster");process.stdout.write(d?d.uuid:"")')
if [ -z "$DB_ID" ]; then
  npx wrangler d1 create storymaster >/dev/null
  DB_ID=$(npx wrangler d1 list --json | node -e 'const l=JSON.parse(require("fs").readFileSync(0,"utf8"));const d=l.find(x=>x.name==="storymaster");process.stdout.write(d.uuid)')
fi
sed -i "s/REPLACE_WITH_D1_DATABASE_ID/$DB_ID/" wrangler.toml
npx wrangler d1 execute storymaster --remote --file=schema.sql
printf '%s' "$ADMIN_TOKEN" | npx wrangler secret put ADMIN_TOKEN
printf '%s' "$SESSION_SECRET" | npx wrangler secret put SESSION_SECRET
npx wrangler deploy
