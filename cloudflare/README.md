# Running on Cloudflare

| Piece | Staging |
|---|---|
| App | Worker `tag-panel-review-staging` |
| Database | D1 `tag-panel-review-staging` |
| Domain | `dev-reviewarc.csamrita.org`, a CNAME at GoDaddy to the Pages project `tag-panel-review-staging-web` |

The Pages project only forwards requests to the Worker (`pages-front/_worker.js`, service binding `APP`).

## Local development

1. `npm install`
2. Create `.dev.vars` with `BETTER_AUTH_SECRET=<any long random string>`.
3. `npx cf d1 migrations apply <staging database id> --local --dir migrations`
4. Test accounts: `SEED_PASSWORD=... node scripts/seed.mjs > <dir>/9001_seed.sql`, then apply that directory the same way.
5. `npm run dev`

## Deploying

Pushes to `feature/**`, `fix/**`, `dev/**` and `cloudflare-migration` deploy staging. This needs the
`CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` repository secrets. By hand: `npm run deploy:staging`.

Only `--mode live` targets the production Worker.
