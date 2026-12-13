# Running on Cloudflare

| Piece | Staging | Production |
|---|---|---|
| Worker | `tag-panel-review-staging` | `tag-panel-review` |
| D1 database | `tag-panel-review-staging` | `tag-panel-review` |
| Pages project | `tag-panel-review-staging-web` | `tag-panel-review-web` |
| Domains | `dev-reviewarc.csamrita.org` | `reviewarc.csamrita.org`, `ds.csamrita.org` (redirects) |

Each domain is a CNAME at GoDaddy to `<pages project>.pages.dev`. The Pages project only forwards
requests to its Worker (`pages-front/_worker.js`, service binding `APP`).

## Switching production from Vercel

1. Stop changes on the old site.
2. Copy the data again: `node scripts/copy-supabase.mjs <production database id> <file with the Postgres URL>`.
   This replaces everything in the target, so never run it after the switch.
3. At GoDaddy, point the `reviewarc` and `ds` CNAMEs to `tag-panel-review-web.pages.dev`
   (before: `7477aff1f6517b0d.vercel-dns-017.com`).
4. Check sign-in, a report and the totals.

## Local development

1. `npm install`
2. Create `.dev.vars` with `BETTER_AUTH_SECRET=<any long random string>`.
3. `npx cf d1 migrations apply <staging database id> --local --dir migrations`
4. Test accounts: `SEED_PASSWORD=... node scripts/seed.mjs > <dir>/9001_seed.sql`, then apply that directory the same way.
5. `npm run dev`

## Deploying

Pushes to `feature/**`, `fix/**`, `dev/**` and `cloudflare-migration` deploy staging. This needs the
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets. By hand: `npm run deploy:staging`.
Pushes to `main` deploy production.

Only `--mode live` targets the production Worker.
