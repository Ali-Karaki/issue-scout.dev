# IssueScout

Find OSS issues that don't appear to have an open PR referencing them. Live at [issue-scout.dev](https://www.issue-scout.dev). Browse issues across multiple projects (TanStack, Vercel, etc.) and filter by status, readiness, and labels.

---

## 1. Prerequisites

- Node.js 18+
- pnpm

---

## 2. Setup

1. **Install dependencies:**

   ```bash
   pnpm install
   ```

2. **Create `.env.local`** with Upstash Redis (required) and optionally a GitHub token for local refresh testing:

   ```
   UPSTASH_REDIS_REST_URL=...
   UPSTASH_REDIS_REST_TOKEN=...
   GITHUB_TOKEN=...   # optional for local; required in production for cron refresh
   CRON_SECRET=...    # optional for local; required in production
   ```

   Data is served from the Upstash cache. A scheduled job (GitHub Actions) refreshes the cache from GitHub every 2 hours when GitHub runs it on time (up to 8 batches of 10 projects per run). No user token is required. For preview deployments, set `NEXT_PUBLIC_SITE_URL` to your deployment URL so Open Graph and metadata use the correct domain.

3. **Add Upstash Redis** (required):

   - Vercel: [Integrations](https://vercel.com/dashboard) → **Browse Marketplace** → **Upstash** → **Upstash KV** → Install and link to your project
   - Add env vars `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` (from Upstash Console, or map Vercel's `KV_REDIS_REST_*` vars to `UPSTASH_REDIS_REST_*` when connecting)

**Verifying KV cache:**

1. Run `pnpm dev` with `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` in `.env.local`.
2. `curl http://localhost:3000/api/debug/cache` — Expect `redis: "ok"` when configured.
3. To populate the cache locally: run `pnpm refresh` (requires `GITHUB_TOKEN`), or `curl -X POST -H "Authorization: Bearer $CRON_SECRET" http://localhost:3000/api/cron/refresh` (requires `GITHUB_TOKEN` and `CRON_SECRET`).
4. [Upstash Console](https://console.upstash.com) → your database → **Data Browser** — After a refresh, you should see keys like `issues:tanstack`, `issues:vercel`.

**Verifying response caching:**

- `curl -I "http://localhost:3000/api/issues?page=1&limit=10"` — Expect `Cache-Control: public, s-maxage=86400, stale-while-revalidate=86400` when data is available.
- Run `pnpm test src/app/api/issues/__tests__/cache-verification.test.ts` — Verifies that identical requests hit the cache (getCachedIssues called once for two requests).

---

## 3. Scripts

| Script | Description |
|--------|-------------|
| `pnpm dev` | Start the development server |
| `pnpm refresh` | Fetch issues from GitHub and upload to Upstash (requires `GITHUB_TOKEN`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) |
| `pnpm build` | Build for production |
| `pnpm start` | Start the production server |
| `pnpm lint` | Run ESLint |
| `pnpm typecheck` | Run TypeScript check |
| `pnpm test` | Run tests |
| `pnpm test:watch` | Run tests in watch mode |
| `pnpm test:coverage` | Run tests with coverage |
| `pnpm test:e2e` | Run E2E tests (starts dev server automatically) |
| `pnpm test:e2e:ui` | Run E2E tests with Playwright UI |

---

## 4. API

### GET /api/issues

| Query param | Type | Default | Description |
|-------------|------|---------|-------------|
| `page` | number | 1 | Page number |
| `limit` | number | 50 | Items per page (max 100) |
| `project` | string | — | Filter by project (e.g. `tanstack`) |

Returns all projects or a single project when `project` is set. Response: `{ issues, summary, pagination }` with `pagination: { page, limit, total, hasMore }`.

### GET /api/issues/[project]

| Query param | Type | Default | Description |
|-------------|------|---------|-------------|
| `page` | number | 1 | Page number |
| `limit` | number | 50 | Items per page (max 100) |

Returns issues for the specified project. Valid project IDs: `tanstack`, `vercel`.

### Other endpoints

| Endpoint | Description |
|----------|-------------|
| `GET /api/digest` | Atom feed of likely-unclaimed issues created or updated in the last 7 days. Params: `project` (comma list), `tech`, `beginner=1`, `limit` (1–100) |
| `GET /api/metrics/[project]` | Repo health metrics for a project's repos (sampled from recent closed PRs and issues) |
| `GET /api/leaderboard` | Top contributors across tracked repos. Params: `project`, `sort=merged\|resolved\|speed`, `limit` |
| `GET /api/profile/[username]` | Aggregated public GitHub data for personalization (languages, PRs in tracked projects). Cached 24h in KV |

### Error codes

| Status | Meaning |
|--------|---------|
| 400 | Invalid project |
| 429 | Rate limit exceeded |
| 500 | Server error |
| 503 | Missing configuration (Redis) or cache empty without GITHUB_TOKEN (run refresh workflow or set GITHUB_TOKEN for fallback) |

---

## 5. Architecture

![Architecture diagram](public/architecture.png)

- **Config:** [src/lib/projects.config.ts](src/lib/projects.config.ts) defines projects and their repos.
- **API:** `GET /api/issues` and `GET /api/issues/[project]` read from the Upstash cache. When the cache is empty and `GITHUB_TOKEN` is set, the API falls back to fetching directly from GitHub and repopulates the cache. A GitHub Actions workflow refreshes the cache in batches via `POST /api/cron/refresh-batch` (see [scripts/refresh-batches.sh](scripts/refresh-batches.sh)), which fetches from the GitHub API and writes to Upstash.
- **Analysis:** Raw issues are normalized in [src/lib/analysis/normalize.ts](src/lib/analysis/normalize.ts), which uses [status.ts](src/lib/analysis/status.ts) (likely_unclaimed, possible_wip, stale) and [readiness.ts](src/lib/analysis/readiness.ts) (high/medium/low scoring).
- **Client:** [src/app/issues/page.tsx](src/app/issues/page.tsx) and [src/app/project/[id]/page.tsx](src/app/project/[id]/page.tsx) fetch from the API, apply filters from [src/lib/filters.ts](src/lib/filters.ts), and render issue cards. Filters are persisted in the URL.

---

## 6. Adding Projects

Edit [src/lib/projects.config.ts](src/lib/projects.config.ts) to add or modify projects. Each project has an `id`, `name`, `description`, and list of `repos` (e.g. `"tanstack/query"`).

---

## 7. Deploying to Vercel

1. Connect your repo to Vercel.
2. Set env vars: `GITHUB_TOKEN`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `CRON_SECRET`. Optionally `NEXT_PUBLIC_SITE_URL` for preview deployments.
3. Add GitHub secret: `CRON_SECRET` (same as Vercel). The refresh workflow reads the site URL from [config/site.json](config/site.json).
4. After first deploy, run the **Refresh cache** workflow manually (Actions → Refresh cache → Run workflow) to populate the cache.
5. The `vercel.json` `ignoreCommand` runs lint, typecheck, and unit tests before deploy. E2E runs in CI only; deploys are gated by CI (including E2E).
6. For production, consider adding error tracking (e.g. Sentry) and monitoring `/api/health` for uptime checks.
7. Rate limiting uses `x-forwarded-for` from the reverse proxy. When deploying to Vercel, the proxy sets this header correctly. If self-hosting, ensure your reverse proxy sets `x-forwarded-for`; otherwise clients could spoof it and bypass rate limits.

---

## 8. Roadmap

**Shipped** (no login required; personal data stays in your browser):

- [x] **Watchlists** — Star issues and track them at `/watchlist` (saved in the browser, export/import as JSON)
- [x] **Issue subscriptions** — Watched issues show what changed since you last looked (new comments, status changes, closed)
- [x] **Notifications** — Header badge for watched issues with unseen updates; opt-in browser notifications (checked at most hourly)
- [x] **Personalization** — `/me`: enter a GitHub username for recommendations and a contribution dashboard (public data only, no OAuth)
- [x] **Issue deduplication** — "Possible duplicate of #n" from duplicate markers, labels and title similarity; optional `hideDuplicates` filter
- [x] **Cross-project debugging** — Related issues referenced in issue bodies, flagged when they point to another tracked project
- [x] **Repository metrics** — Repo health on project pages: median/p75 PR merge time, merge rate, issue close time (from a recent sample; close/merge time approximates responsiveness)
- [x] **Contribution leaderboards** — `/leaderboard`: merged PRs, issues resolved via PR references, median merge speed
- [x] **Weekly digests** — Atom feed at `/api/digest` (filters: `project`, `tech`, `beginner=1`) for feed readers or RSS-to-email
- [x] **Repository onboarding guides** — "Get started" panel per repo; optional per-project `onboarding` override in config
- [x] **One-click environments** — Open in Codespaces / github.dev from projects and issues
- [x] **Code area detection** — Likely code areas from area-style labels and paths mentioned in the issue body
- [x] **Work-in-progress indicators** — Assigned issues and author claims ("I'm working on this") read as "Possibly active"

**Next:**

- [ ] Code areas from commit history and repo file trees
- [ ] WIP signals from issue comments
- [ ] Synced watchlists and email digests (needs accounts)

---

## 9. Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, scripts, and PR process.
