# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

> **Keep this file current.** When you add a new module, env var, agent, or PM2 process — update the corresponding section here in the same PR. The file is read into every Claude Code session and stale entries get treated as ground truth.

## Overview

Vizora is a digital signage management platform. Businesses manage and distribute content to display screens across locations via an admin dashboard, with real-time updates over WebSocket.

## Architecture

Nx monorepo with pnpm workspaces. Five services with strict port assignments:

| Service | Tech | Port | Package |
|---------|------|------|---------|
| Middleware API | NestJS 11 | 3000 | `@vizora/middleware` |
| Web Dashboard | Next.js 16 (App Router) | 3001 | `@vizora/web` |
| Realtime Gateway | NestJS + Socket.IO | 3002 | `@vizora/realtime` |
| Grafana | - | 3003 | Docker only |
| MinIO (S3 storage) | - | 9000/9001 | Docker only |

**Ports are hardcoded and enforced** — both middleware and realtime validate their port at startup and exit if misconfigured.

Shared packages:
- `@vizora/database` — Prisma ORM client (PostgreSQL), used by middleware and realtime

Infrastructure (via `docker/docker-compose.yml`): PostgreSQL 16, Redis 7, MongoDB 7, MinIO, ClickHouse 24, Grafana

## Development Commands

```bash
# Setup
pnpm install
docker-compose -f docker/docker-compose.yml up -d
pnpm --filter @vizora/database db:generate    # Generate Prisma client
pnpm --filter @vizora/database db:migrate     # Run migrations

# Run all services
pnpm dev

# Individual services via Nx
npx nx serve @vizora/middleware
npx nx dev @vizora/web
npx nx serve @vizora/realtime

# Build
npx nx build @vizora/middleware
npx nx build @vizora/web
npx nx build @vizora/realtime
```

## Testing

```bash
# Middleware unit tests (Jest, mocked DB)
pnpm --filter @vizora/middleware test
# Filter by path REGEX. Pass the pattern positionally — `-- --testPathPattern=X`
# does NOT work: everything after `--` is positional to jest, so it silently
# treats the literal "--testPathPattern=X" as the regex, matches nothing (or the
# wrong subset via an embedded `|`), and can report a false green.
pnpm --filter @vizora/middleware test -- "content.service"
pnpm --filter @vizora/middleware test -- "api-key|plans"   # alternation works

# Middleware E2E tests (Jest, real DB via docker-compose.test.yml)
pnpm --filter @vizora/middleware test:e2e
pnpm --filter @vizora/middleware test:e2e:full  # starts test DB, runs tests, stops DB
# The test stack waits for healthy containers. Schema pushes target the local
# test database on 5433 through @vizora/database.
# For a new EMPTY database only, with DATABASE_URL explicitly set, run
# pnpm --filter @vizora/database db:bootstrap-empty. Use migrate deploy for upgrades.
# `billing-persistence.e2e-spec.ts` is the ONLY proof that the billing upsert and
# the billingEventAt compare-and-set behave as claimed — every other billing spec
# mocks Prisma, so neither construct had ever executed against Postgres.

# Web unit tests (Jest + jsdom + React Testing Library)
pnpm --filter @vizora/web test

# Dockerfile.web sets VIZORA_STANDALONE=true to package the Next.js server.
# Set NEXT_PUBLIC_API_URL, NEXT_PUBLIC_SOCKET_URL and BACKEND_URL as build
# arguments when using different origins. Local Next.js builds use next start.

# Playwright E2E tests (requires all services running)
npx playwright test                          # all 26 spec files
pnpm test:e2e:display                        # separate Electron test with local S3, API and realtime
npx playwright test e2e-tests/01-auth.spec.ts  # single spec
npx playwright test --headed                 # with browser UI
```

Playwright runs sequentially (1 worker) to avoid DB race conditions. Retries: 2 in CI, 0 locally.

## Key Architectural Patterns

**Dual JWT authentication**: Separate secrets for users (`JWT_SECRET`) and display devices (`DEVICE_JWT_SECRET`). Devices authenticate via device-specific JWT in WebSocket handshake.

**API-key entitlement is checked at AUTH time, never by revoking keys (B2)**: `ApiKeyGuard` is the
only api-key authentication path (`JwtAuthGuard` delegates to it), so every current and future
`@AllowApiKey()` route inherits the gate automatically — there is nothing per-route to wire. A
downgrade leaves the key row untouched and simply denies USE with **403** (not 401 — the credential
is valid, the plan is not); re-upgrading restores the same key with no reissue. The predicate is
`hasApiAccess(tier, status)` in `billing/constants/plans.ts` — `API_ACCESS_TIERS` (pro/enterprise)
is an allow-list that fails closed, `API_BLOCKED_STATUSES` (suspended/canceled) is a deny-list
mirroring `SubscriptionActiveGuard`, so `past_due`/`publish_locked` keep working. **Changing
`API_ACCESS_TIERS` is a product decision** — it silently breaks live customer integrations.
**Creating a key is deliberately ungated in v1** — a free-tier admin can still mint one that will
never authenticate (`api-keys.controller.ts` POST has `RolesGuard` only); warning at create time is
a tracked UX follow-up, not an oversight. **The allow branch was unreachable for Razorpay
customers until B3** — `subscriptionTier` was never written on that purchase path, so they sat on
tier `free` and were denied. B3 closed it: `subscription.activated`/`subscription.charged` persist
the tier through `applyTierFromPlan`, provided the matching
`RAZORPAY_<TIER>_<INTERVAL>_PLAN_ID` is configured (an unrecognized plan id skips the tier write
and escalates rather than downgrading). The manual escape hatches remain a super-admin tier edit
(`PATCH /api/v1/admin/organizations/:id`) or the kill switch
`API_KEY_ENTITLEMENT_GATE_ENABLED=false` (only that exact string works; anything else is ignored
and warned about once).

**WebSocket room architecture**: Realtime gateway uses `device:{deviceId}` and `org:{organizationId}` rooms. Devices join both on connect. Dashboard clients join org rooms for live status updates.

**Device status persistence — Redis is WRITE-ONLY on this path**: online/offline is written to
both Redis and PostgreSQL, but **every read comes from PostgreSQL**. `RedisService.getDeviceStatus`
and `HeartbeatService.getDeviceHealth` have **zero callers** (the only mention of the latter is a
comment in `displays.service.ts:305`). The dashboard reads `GET /api/v1/displays` →
`DisplaysService.findAll`, a plain Postgres `findMany`; Redis is not consulted. Do not describe
this as "Redis fast reads" — and do not wire new reads to those methods on the assumption they are
live. Either revive them deliberately, with a reason, or delete them.

**Device status freshness**: `status` is a *recent observation*, not a live fact. Three different
signals feed it — a live socket, a heartbeat message, and a DB timestamp comparison. The heartbeat
Postgres write is throttled to 60s (`HEARTBEAT_DB_REFRESH_INTERVAL_MS`), the offline threshold is
120s (`packages/database/src/lib/device-constants.ts`), and `detectOfflineDevices` runs on minute
boundaries. Socket.IO ping/pong (25s + 20s) is the fastest detector at ~45s. So the DB can read
"online" for ~45s after a hard death, and up to ~180s if `handleDisconnect` never fires. UI must
present freshness alongside status rather than implying live truth.

**`assigned` != `delivered` != `acknowledged` != `playing`** — a hard invariant. `currentPlaylistId`
is the operator's assignment, written before any device is contacted. The delivery ack exists on
only two of four channels, lives in Redis under a TTL, is never persisted and is exposed by no API.
**No `deliveredAt`/`acknowledgedAt`/`playing` field exists.** Never label an assignment as what a
screen is showing. An offline device legitimately keeps playing cached content, and a deferred
assignment is replayed by the gateway on reconnect — so offline is not assignment failure.

**Durable device time-series (ClickHouse)**: ClickHouse is now wired (was provisioned-but-dark). The realtime gateway batches a `device_health_samples` row on every heartbeat via `ClickHouseService` (`realtime/src/services/clickhouse.service.ts`) — buffered, async, fire-and-forget, **fail-open** (a ClickHouse outage never touches the heartbeat path). The middleware reads it (`middleware/src/modules/clickhouse/`) for **real** uptime: `AnalyticsService.getDeviceUptime`/`getUptimeSummary` compute uptime as the fraction of 5-min buckets holding ≥1 sample, and return a clearly-labelled `insufficient_data` (`uptimePercent: null`, `measured: false`) when there is no history or ClickHouse is unreachable — never a fabricated number. A `ClickHouseWatchdogService` @Cron (§12a) alerts via Sentry when displays are active but samples stop arriving. Config is `CLICKHOUSE_*` (see `.env.example`); reads/writes fail-open and never hard-fail boot. Canonical DDL: `docker/clickhouse/init.sql` (app also creates it idempotently on startup).

**Device offline detection — two distinct mechanisms, do not conflate them**:
`DisplaysService.detectOfflineDevices()` is a `@Cron(EVERY_MINUTE)` firing on the **transition**
`online → offline`, emitting `device.offline`, which the alert-rule engine turns into per-tenant
email. That is edge-triggered and is *not* outage coverage — it emits nothing for a display already
offline, a missed transition, or an outage that persists. `PersistentOfflineReconciler`
(`displays/persistent-offline.reconciler.ts`, `*/15`) closes that gap as an **internal aggregate
signal only**: cross-org in-process query, excludes `isDisabled`, sets
`vizora_persistent_offline_displays`. It creates no incident and sends nothing — it holds no event
emitter, asserted by test. Gated by `PERSISTENT_OFFLINE_RECONCILE_ENABLED`. **Before adding incident
writes or notifications, read the activation gate in its docblock** — the cron fires in both PM2
cluster instances. See `docs/plans/2026-08-02-persistent-offline-monitoring.md`.

**Cluster crons — `@Cron` fires in BOTH PM2 instances; locking is per-cron and asymmetric**:
middleware runs 2 instances in cluster mode and `@nestjs/schedule` fires every `@Cron` in EVERY
one (proven in prod: `AlertRulesService` logged twice at 18:00 and 19:00, once per worker PID).
`CronLeaderService.runExclusive(name, fn)` (`common/services/cron-leader.service.ts`, provided +
exported by the `@Global` `CommonModule`) takes a per-cron Redis `SET NX EX` lock so one instance
runs per tick. **Do NOT wrap every cron** — the decision is per-cron and both directions are
enforced by a source-scan test (`common/services/cluster-cron-policy.spec.ts`).

- **Leader-locked (7)**: `billing-lifecycle.handleTrialLifecycle` (trial reminder email has no
  dedup at all — the only customer-visible double-fire), `template-refresh.processTemplateRefresh`
  (doubles outbound calls to customer data sources + OpenWeather quota every minute, and races on
  the `metadata` blob), `data-retention.runRetentionPolicy`, `analytics.cleanupOldImpressions`,
  `clickhouse-watchdog.checkDeviceHealthFreshness` (duplicate Sentry alerts),
  `validation-monitor.handleHourlyValidation` (cost only — ~400 redundant queries/hour), and
  `content.checkExpiredContent` (cannot corrupt — the second runner's `playlistItem.findMany`
  comes back empty, and concurrent `playlist.updatedAt` bumps are monotonic so the vizora-tv `>`
  gate is safe — but it costs a redundant identical fleet push to every device plus a duplicate
  `content.expired` emit every hour).
- **Deliberately NOT locked** because something else already dedupes: `detectOfflineDevices` +
  `resetStalePairingDevices` (idempotent `updateMany`; the duplicate `device.offline` is absorbed
  by `AlertRulesService.tryClaimDedupWindow`), `handleGracePeriodExpiry` (the status-guarded CAS in
  `EntitlementService.advanceRung` gates every side effect — **that guard is load-bearing for
  cluster mode**), `checkLadderFreshness` (duplicate log line only), `healMissingDefaultRules`
  (P2002 on the unique index), `alert-rule.evaluator` (CAS dedup).
- **MUST run in every instance — never lock these**: `continuous-health-monitor.runHealthCheck`
  (per-worker in-memory probe state that only that worker's `/health` serves) and
  `persistent-offline.reconciler.reconcile` (in-process Prometheus gauge; each worker serves its
  own `/internal/metrics`, so locking freezes the loser's gauge at a stale value forever).
- **Fail-open semantics**: if Redis is unavailable the body RUNS anyway — a skipped cron is worse
  than a rare double-fire — and every fail-open logs at WARN with a per-cron counter (§12b). So the
  lock is a de-duplicator, not a guarantee: **customer-visible paths still need their own
  idempotency underneath it** (this is why `expireTrials` also does a status-guarded `updateMany`).
  It is a FAN-OUT lock, not mutual exclusion over time: it does not prevent overlapping runs of a
  slow cron, and a leader that dies mid-run loses that run until the next window — 24h for a daily
  cron (backlog: completed-marker key).

**Content system**: Supports image/video/url/html types. Template rendering via Handlebars. File validation with magic number verification to prevent MIME spoofing. Expiration system with automatic replacement content.

**Marketing `.mkt` scope (and its pending supersession)**: `globals.css` defines a `.mkt`
scope applied to the 7 public routes (`/`, 5 legal pages, the auth layout) that re-tunes the
shared `.eh-*` utilities for the light substrate **without** touching their unscoped
definitions — which the dashboard also consumes. That isolation is why the marketing rebrand
could ship without restyling the app. **A full-app rebrand was approved 2026-08-03**, which
changes the goal (the app SHOULD match) but not the mechanic (shared rules must still be
changed deliberately and verified on both surfaces). Note the app already has a working light
theme pointing at an older warm-cream palette, so three palettes currently coexist. See
`docs/plans/2026-08-03-full-app-rebrand.md` before touching `.eh-*` or the `:root` light tokens.

**Declared state machines — descriptive, not enforced**: `packages/database/src/lib/state-machines.ts`
declares six status vocabularies (`displayStatus`, `subscriptionStatus`, `contentStatus`,
`supportRequestStatus`, `supportRequestPriority`, `opsIncidentStatus`): each state's label, meaning,
tone, whether any server path writes it, and the transitions the write sites perform today (cited to
file:line). Nothing consults it at runtime and **no production code imports it yet** — every status
column is still a free `String`. `scripts/ops/state-machine-conformance.test.ts` (runs under
`pnpm test:ops`) pins every known retyped copy (DTOs, Zod schemas, web unions, badge maps, ops/agent
writes) to its definition by anchored source extraction; a missing file, a missing or ambiguous anchor,
or a zero-value extraction FAILS rather than skipping. Disagreements that exist today are listed in
`KNOWN_DRIFT` with a reason, and an entry that no longer reproduces fails the test, so the list can
only shrink. **Fix the drift or justify the entry; never loosen an extractor to get green.** Design:
`docs/plans/2026-11-23-state-machine-definitions.md`.

**Response envelope**: Global `ResponseEnvelopeInterceptor` wraps all responses in `{ success, data, meta }`. Skip with `@SkipEnvelope()` decorator on individual endpoints.

**API versioning**: All routes prefixed with `/api/v1`. Nginx has backwards-compat rewrite from `/api/` to `/api/v1/`.

**Security layers**: Global SanitizeInterceptor on all responses (XSS) — skips template fields (`templateHtml`, `htmlContent`, `customCss`). CSRF middleware, Helmet headers, rate limiting (3-tier: short/medium/long, 100x relaxed in dev/test), cookie-based auth with httpOnly cookies.

**Interceptor order matters**: LoggingInterceptor runs before SanitizeInterceptor so raw input is logged for debugging.

**nginx `add_header` inheritance silently drops parent headers**: a `location` block declaring *any* `add_header` discards *every* `add_header` from the enclosing `server` block. Prod's vizora.cloud server block sets `Strict-Transport-Security` and `Permissions-Policy` — so adding one cache/disposition header to a location deletes both without warning. This is already live: `location /uploads/` declares `add_header Cache-Control "public"` and consequently returns no Permissions-Policy and an HSTS value that is actually NestJS Helmet's leaking through the proxy. **Any new nginx location must re-declare every header it still wants.** Prod nginx is host-installed at `/etc/nginx/sites-enabled/vizora` and is NOT generated from `docker/nginx/nginx.conf`.

**DataSourceRegistry pattern**: Content service uses a registry instead of N individual data-source constructor injections. Tests must mock the registry with `.get(type)` method.

## Environment Variables

> Source of truth for every supported var is `.env.example`. The list below is the curated subset that matters for understanding the system. **When adding a new env var: add it to `.env.example`, the relevant section here, AND any docstring/JSDoc that consumes it.**

### Core

```
DATABASE_URL            # PostgreSQL connection string
REDIS_URL               # Redis connection URL
NODE_ENV                # development | production
PORT, MIDDLEWARE_PORT, WEB_PORT, REALTIME_PORT  # Service ports (3000 / 3001 / 3002 / 3002)
TRUST_PROXY_HOPS        # Trusted reverse-proxy hop count for Express req.ip/rate-limit keys (default 1)
CORS_ORIGIN             # Comma-separated allowed origins
DEVICE_NULL_ORIGIN_CORS # 'enabled' (exact string only; anything else = off, warned once) lets packaged
                        #   webOS/Tizen apps (file:// => `Origin: null`) call 5 exact device routes, never
                        #   with credentials. CORS only. See middleware/src/modules/common/cors/cors-policy.ts
```

### Auth

```
JWT_SECRET              # User auth JWT secret (min 32 chars)
JWT_EXPIRES_IN          # Access-token lifetime, default 30m (short-lived; frontend auto-refreshes on 401). Clamped [60s, 7d]. Set 7d to restore long-lived tokens.
REFRESH_TOKEN_TTL_DAYS  # Refresh-token session lifetime in days (default 30, clamped [1,365]). Opaque random token, sha256-hashed at rest; no separate secret.
DEVICE_JWT_SECRET       # Device auth JWT secret (min 32 chars; separate from JWT_SECRET)
MFA_ENCRYPTION_KEY      # AES-256-GCM key (min 32 chars) for TOTP-secret encryption at rest (auth #2). Fail-closed: MFA ops refuse to run if unset. Non-MFA login unaffected. Keep CONSTANT across deploys (rotating it orphans every stored TOTP secret).
API_KEY_ENTITLEMENT_GATE_ENABLED  # B2 API-key entitlement gate. ENABLED BY DEFAULT (leave unset).
                              #   Only the exact string 'false' disables it — 'true'/'0'/anything
                              #   else is IGNORED and leaves it ON (warned once at startup).
                              #   Emergency lever only. Before B3 `subscriptionTier` was never
                              #   written on the Razorpay purchase path, so a paying Razorpay
                              #   customer sat on tier 'free' and got denied; B3 fixed that, but
                              #   a MISSING RAZORPAY_<TIER>_<INTERVAL>_PLAN_ID still leaves the
                              #   tier unwritten (loudly — logger.error + Sentry).
INTERNAL_API_SECRET     # Required in prod — service-to-service auth (middleware ↔ realtime)
BCRYPT_ROUNDS           # Password hashing rounds (10-15, default 12)
GOOGLE_CLIENT_ID        # Optional — Google OAuth client ID
NEXT_PUBLIC_GOOGLE_CLIENT_ID  # Same value, for the GSI button. REBUILD REQUIRED — it is a
                              #   build input, not a runtime one. See the NEXT_PUBLIC_* section
                              #   below and deploy/web-build-inputs.json (currently unset)
NEXT_SERVER_ACTIONS_ENCRYPTION_KEY  # Stable Next.js Server-Action key — KEEP CONSTANT across deploys
```

### Manual verification scripts

```
VIZORA_TEST_USER_TOKEN          # Fresh local user JWT for manual helper scripts; never commit real values
VIZORA_TEST_DEVICE_TOKEN        # Fresh local device JWT for realtime/device-content manual helper scripts
VIZORA_TEST_DEVICE_IDENTIFIER   # Optional device identifier override for manual realtime scripts
VIZORA_TEST_PLAYLIST_ID         # Optional playlist id override for manual content-delivery script
VIZORA_TEST_CONTENT_ID          # Optional content id override for manual heartbeat/impression payloads
DEMO_TENANT_PASSWORD            # REQUIRED by scripts/marketing/*. No default — the scripts refuse to
                                # run without it, and the seed also refuses any non-local DATABASE_URL
CAPTURE_BASE_URL                # Optional capture-target override (must be localhost)
```

These variables are for local manual verification only. Generate tokens through
the local login/pairing flow; user and device tokens must belong to the same
local organization and test data set.

### Web frontend (NEXT_PUBLIC_*)

> **`deploy/web-build-inputs.json` is the authoritative record** for these — where
> each is consumed, whether it is a CI build input or intentionally unset, its
> production value, and its per-consumer default. `scripts/ops/web-build-inputs.test.ts`
> fails CI when a newly consumed variable is missing from it, when an entry has no
> consumer, or when a declared CI input is not actually supplied to the build.

**`NEXT_PUBLIC_*` is not "client = build-time, server = runtime".** Set at build it is
constant-folded into a literal in BOTH bundles; unset at build it stays a
`process.env` lookup, which reads live env on the server but is `undefined`
**permanently** in the browser. So one of these cannot be introduced later by editing
prod `.env` and reloading PM2 — that changes the server and silently cannot change the
browser. `ecosystem.config.js` re-injects `NEXT_PUBLIC_GOOGLE_CLIENT_ID` at PM2 start
on that mistaken assumption; it is harmless only because the prod value is empty.

```
NEXT_PUBLIC_API_URL            # CI build input — https://vizora.cloud. Also joins the
                               #   trusted-origin set gating device-content token append
NEXT_PUBLIC_SOCKET_URL         # CI build input — https://vizora.cloud. Required in a
                               #   production build (next.config.security.js throws)
NEXT_PUBLIC_SENTRY_DSN         # intentionally unset — Sentry is a stub (@sentry/nextjs
                               #   is not a dependency; initSentry() has no call site)
NEXT_PUBLIC_SCHEDULES_ENABLED  # intentionally unset — feature off; enabling it is a
                               #   BUILD input, not a .env change
NEXT_PUBLIC_GOOGLE_CLIENT_ID   # intentionally unset — enabling GSI requires a CI build
                               #   input; setting it in prod .env is a silent no-op
BACKEND_URL                    # Server-side API URL (used by next.config proxy)
```

### Display client

```
DISPLAY_UPDATE_FEED_ALLOWLIST  # Comma-separated hosts allowed for Electron display auto-update feeds. Bare hostnames or URLs are accepted; only the host is used. Default code allowlist is updates.vizora.cloud. Packaged display clients reject loopback feeds; packaged update testing and production rollout require an allowlisted HTTPS host with signed releases.
```

### Storage / S3 / MinIO

```
MINIO_ENDPOINT, MINIO_PORT, MINIO_BUCKET, MINIO_USE_SSL
MINIO_ACCESS_KEY, MINIO_SECRET_KEY
AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY  # Used by S3 SDK paths (e.g. backup S3)
BACKUP_S3_BUCKET        # Optional — S3 bucket for off-site DB backups
BACKUP_DIR              # Local backup dir (default /var/backups/vizora)
BACKUP_RETENTION_DAYS   # Daily backup retention (default 7)
```

### Billing

> Provider is picked from the org's country: `IN` → Razorpay, everything else → Stripe.
> Full annotated block is in `.env.example` (it had ZERO billing vars before B3).

```
STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET
RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET
STRIPE_<TIER>_<INTERVAL>_PRICE_ID      # STRIPE_PRO_YEARLY_PRICE_ID, ...
RAZORPAY_<TIER>_<INTERVAL>_PLAN_ID     # RAZORPAY_PRO_YEARLY_PLAN_ID, ...
RAZORPAY_<TIER>_PLAN_ID                # LEGACY — honoured as the MONTHLY alias only
BILLING_VALIDATION_STRICT              # 'true' fails boot on a MISSING id; default warns
```

**Razorpay plan ids are interval-dimensioned (B3).** A Razorpay Plan carries its own
period, so monthly and yearly are two distinct plan objects. The old single-dimension
`RAZORPAY_<TIER>_PLAN_ID` could only ever bill one cadence — picking "yearly" in
checkout billed monthly. The legacy name still resolves as the **monthly** alias; there
is deliberately **no legacy fallback for yearly** (a missing yearly id must fail loudly
at checkout, not quietly re-bill).

**These ids are read in BOTH directions.** Forward (tier → id) decides what the customer
is *charged*; reverse (id → tier, `razorpayPlanIdToTier` / `stripePriceIdToTier`) decides
what the webhook *entitles* them to. An id present in the provider dashboard but absent
here makes the lifecycle webhook log an error, capture to Sentry and **skip the tier
write** — it is never coerced to `free`. Two tiers (or two intervals) sharing one id is
ambiguous: that id is **removed from the reverse index** (so it resolves to null and takes
the same skip-and-escalate path) and boot logs an error + Sentry. It deliberately does
**not** throw — refusing to boot would take displays, content and auth down in both
cluster instances over a billing typo (#101). A *missing* id still fails boot under
`BILLING_VALIDATION_STRICT=true`.

**A webhook only grants a paid tier under a status that asserts a LIVE, PAID
subscription** — `BillingService.TIER_GRANTING_STATUSES`, currently exactly `active`.
Pre-payment statuses (Razorpay `created`/`authenticated`, Stripe `trialing`) and terminal
ones (`cancelled`/`completed`/`expired`, `canceled`/`incomplete_expired`) must never write
one, and `trialEndsAt` is never cleared on a `trial` status — doing so made
`SubscriptionActiveGuard` deny every write for a tenant that had paid nothing. An
unmapped status writes nothing at all.

**One entitlement-write site**: `BillingService.writeEntitlement`, used by
`applyTierFromPlan` (the lifecycle events), the cancellation handler and
`handleCheckoutCompleted`. Do not add a second. It is a **compare-and-set** —
`updateMany` carrying the `billingEventAt <= eventAt` predicate in its WHERE, so Postgres
arbitrates between the two PM2 cluster instances; a read-then-write cannot. Declining to
advance the mark never drops the predicate — ordering and mark-advancement are separate
decisions (`advanceMark`). `Organization.billingEventAt` orders entitlement writes so a
retried older event cannot overwrite newer state — it is **not** `entitlementStateSince`
(the dunning clock).

**The ladder's own writes are NOT inside `writeEntitlement`**, so any path that delegates
to `EntitlementService` must WIN THE CAS FIRST via `claimEntitlementTransition` and only
then call `beginPastDue`/`recover`. Calling the ladder and stamping afterwards leaves the
mutation unguarded: a concurrent capture and failure both pass the cheap JS pre-check, the
capture wins the CAS, and the failure's `beginPastDue` still flips the org to `past_due`
with a fresh clock — after which nothing rescues it, because `applyTierFromPlan` leaves the
status to the ladder while an episode is open.

**Entitlement follows BILLING STATE, and every tier move writes the whole set.**
`tierEntitlementFields()` in `constants/plans.ts` is the single definition of what a tier
implies (tier + screenQuota + **storageQuotaBytes**) and is used by the webhooks, the API
cancel/plan-change paths **and entitlement-ladder rung 3** — which is the highest-volume
route to free (silent non-payment) and used to write a hardcoded pair, leaving a downgraded
org on its old storage quota forever. `paused` collapses entitlement (the provider has
stopped charging) but does NOT clear the subscription id, because it is resumable;
only genuinely dead statuses do (`DEAD_SUBSCRIPTION_STATUSES`). **Recovery from a dunning
rung happens only on a MONEY event** — `handlePaymentSucceeded` and a paid
`checkout.session.completed`, never a lifecycle `active`, which Stripe also emits for
metadata edits and payment-method attaches.

**Being LIVE and being ENTITLED are different questions.** `LIVE_PROVIDER_STATUSES`
(active/past_due/unpaid) decides whether a subscription is the customer's current one — it
gates the second-checkout guard (both providers) and permits a plan change from dunning.
`TIER_GRANTING_STATUSES` (active only) decides whether a paid tier may be written. A
past_due subscriber may therefore change plan while the local tier write waits for payment.

Admin `PlanForm` has `razorpayPlanIdMonthly`/`razorpayPlanIdYearly` fields: **not wired**.
Env is canonical; nothing reads the DB columns.

### Observability

```
SENTRY_DSN              # Sentry error tracking (optional)
SENTRY_RELEASE          # Release tag for Sentry
GRAFANA_ADMIN_USER      # Required — Grafana admin username (no insecure default)
GRAFANA_ADMIN_PASSWORD  # Required — Grafana admin password
METRICS_TOKEN           # Optional — Bearer token for /internal/metrics from non-localhost
```

### Email + alerts

```
SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM, SMTP_TO
SMTP_PASSWORD           # Legacy alias accepted by middleware; prefer SMTP_PASS
SLACK_WEBHOOK_URL       # Slack incoming webhook for ops status changes
HEALTHCHECKS_HEALTH_GUARDIAN_URL  # External heartbeat for the ops dead-man (see "Autonomous Operations")
EMAIL_FROM              # Default sender for transactional mail
APP_URL, WEB_URL        # Public web URL for backend-generated email links; must not point at localhost in prod
```

### MCP Server (see also `docs/agents-mcp-server-design.md`)

```
MCP_TOKEN_TTL_DAYS                # Max issuance TTL in days. Default 90. Min 1.
MCP_RATE_LIMIT_PER_MIN            # Per-token per-minute cap. Default 60.
MCP_RATE_LIMIT_PER_DAY            # Per-token per-day cap. Default 1000.
MCP_RATE_LIMIT_BUCKET_CAP         # Max distinct tokens tracked in the in-memory bucket Map. Default 10000. Older buckets are evicted when the cap is hit (warn log when this happens).
```

### Agent System (business agents — see also `docs/agents-architecture.md`)

```
AGENT_STATE_DIR         # Override state-file directory (default: <cwd>/logs/agent-state)
AGENT_AI_PROVIDER       # heuristic | openai | anthropic (heuristic is default + always available)
AGENT_ORCHESTRATOR_ENABLED        # Feature flag — orchestrator agent
BILLING_REVENUE_ENABLED           # Feature flag — billing-revenue agent
CONTENT_INTELLIGENCE_ENABLED      # Feature flag — content-intelligence agent
SCREEN_HEALTH_CUSTOMER_ENABLED    # Feature flag — screen-health agent
LIFECYCLE_LIVE          # Customer-lifecycle: actually send emails (default false)
LIFECYCLE_TEST_EMAILS   # Comma-separated allowlist of email recipients in test mode
OPENAI_API_KEY          # Required when AGENT_AI_PROVIDER=openai
ANTHROPIC_API_KEY       # Required when AGENT_AI_PROVIDER=anthropic
```

### Operations (PM2 cron-managed agents)

```
OPS_EMAIL, OPS_PASSWORD # Service-account credentials used by ops scripts
OPS_ALERT_EMAIL         # Preferred ops alert recipient. When set, ops alerts go here; otherwise falls back to SMTP_TO. Use to send ops alerts to a different mailbox than transactional mail.
REALTIME_URL            # Realtime gateway base URL (default http://localhost:3002)
WEB_URL                 # Web frontend base URL (default http://localhost:3001)
VALIDATOR_BASE_URL      # Middleware base URL for ops scripts (default http://localhost:3000)
RETENTION_DAYS          # Audit/log retention used by db-maintainer
PERSISTENT_OFFLINE_RECONCILE_ENABLED  # 'true' enables PersistentOfflineReconciler (middleware, */15).
                        # INTERNAL signal only — queries, logs and sets a gauge; sends nothing.
                        # Default off. Enabled on prod 2026-08-03.
TV_DOWNLOAD_MONITOR_ENABLED  # 'true' makes health-guardian probe /tv + /downloads/vizora-display.apk
                        # (200 + APK MIME type + non-zero length). No auto-remediation.
                        # Default off — the URLs 404 until an approved APK is published; enable it
                        # in the SAME change that publishes the first APK, never before.
TV_APK_URL, TV_PAGE_URL # Optional overrides for the two probed URLs (default the vizora.cloud ones)
GUARDIAN_TIMEOUT_RESTART_THRESHOLD  # Consecutive probe TIMEOUTS before health-guardian answers
                        # one with `pm2 restart`. Default 3 (~10 min at */5). Matched STRICTLY
                        # as /^[0-9]+$/ — `parseInt` truncates rather than rejecting, so '1e9'
                        # would silently become 1 and hand an operator reaching for "never
                        # auto-restart" the exact opposite. Non-integer or <1 is ignored +
                        # logged; above 12 (~1h) is honoured but logged as effectively disabling
                        # the auto-restart. A listening-but-slow process and a dead
                        # one are identical at the socket, but only one is fixed by a restart —
                        # and restarting the other spends the CPU it is already short of. In the
                        # 2026-08-19..23 prod window ALL 6 UNHEALTHY verdicts were timeouts and 0
                        # were ECONNREFUSED, so every restart hit a live listener. Persistence is
                        # the discriminator: starvation clears within a cycle, a hang does not.
                        # Set 1 to restore restart-on-first-timeout when a service IS hung and is
                        # not recovering — the streak lives in `ops-state.json`, so a persistent
                        # state-read failure can stall it below the threshold (the guardian logs
                        # `STATE PERSIST FAILED` and exits 2 when that happens).
CONFIG_DRIFT_DETECTOR_ENABLED  # 'true' enables the B1 config-drift detector (ops, hourly).
                        # READ-ONLY: compares each service's effective config against what a
                        # fresh process would consume, and runs the services' own boot
                        # validators against the fresh-start config. Never repairs, never
                        # restarts, never writes a config file. Secrets are compared in memory
                        # and only MATCH/DRIFT is emitted — no fingerprint ever reaches logs,
                        # alerts or ops-state.json. Needs /proc read access for the service
                        # PIDs plus `pm2 jlist`. Default off.
                        # Design: docs/plans/2026-08-12-config-drift-detection-design.md
CONFIG_DRIFT_PG_CONTAINER  # Postgres container for the read-only `SHOW max_connections` read
                        # (default vizora-postgres). **`psql` is NOT installed on the prod
                        # host** — Postgres runs in Docker — so host-only `psql` calls fail
                        # there. Host psql is tried first, this is the fallback; empty disables
                        # it. Shared by `db-maintainer`, which uses the same host→container
                        # ordering. Both derive the DB user/database from `DATABASE_URL` and
                        # pass the password via `PGPASSWORD` in the child env — never argv,
                        # which `ps` exposes.
```

> **`SMTP_PASS` / `SMTP_FROM` are not optional aliases.** `scripts/ops/lib/alerting.ts`
> `sendEmailAlert()` reads `SMTP_PASS` and `SMTP_FROM` — **not** `SMTP_PASSWORD` or
> `EMAIL_FROM`. A host that only has the latter pair fails SMTP auth silently (the error
> is swallowed), so ops alerts vanish even with a recipient configured. Set all four.

### Third-party

```
OPENWEATHER_API_KEY     # Optional — OpenWeatherMap API key for weather widget
```

## Project Structure Highlights

```
middleware/src/modules/    # NestJS modules:
                           #   admin, agents, analytics, api-keys, auth, billing,
                           #   common, config, content, database, display-groups,
                           #   displays, fleet, folders, health, mail, mcp, metrics,
                           #   notifications, organizations, playlists, redis,
                           #   schedules, storage, support, template-library, users
middleware/src/modules/agents/  # Business-agent infrastructure (PR #32, 2026-04-19):
                                #   AgentStateService, agent-state.schema, controllers
                                #   for /api/v1/agents/* — see docs/agents-architecture.md
middleware/src/modules/mcp/     # Model Context Protocol server — read-only tool surface
                                # for agents (Vizora-internal + future Hermes sidecar).
                                # See docs/agents-mcp-server-design.md and the "MCP
                                # Server" section below.
middleware/src/modules/common/  # Shared guards (csrf), interceptors (logging, sanitize, response-envelope), middleware (csrf)
middleware/test/           # E2E test specs (*.e2e-spec.ts)
packages/database/prisma/schema.prisma  # Data model: Organization, User, Display, Content, Playlist, Schedule, DisplayGroup, Tag, AuditLog, AdminAuditLog, McpToken, McpAuditLog, ContentRecommendation, CustomerIncident, ...
web/src/app/               # Next.js App Router: (auth)/, dashboard/, api/, product/
web/src/lib/hooks/          # useSocket, useRealtimeEvents for WebSocket integration
realtime/src/gateways/     # device.gateway.ts — main WebSocket handler
scripts/agents/            # Business agents (cron + on-demand): customer-lifecycle, support-triage, etc.
scripts/ops/               # Autonomous ops agents (PM2 cron) — see "Autonomous Operations"
deploy/tv/, deploy/nginx/  # Source of truth for the customer APK install surface (vizora.cloud/tv +
                           #   /downloads/vizora-display.apk). Static page + nginx location blocks;
                           #   prod nginx is host-installed so these are copied deliberately, not generated.
deploy/host/memwatch/      # READ-ONLY host memory sampler (bash, cron.d every minute, 15s samples) so a kernel
                           #   OOM victim pid can be joined to its cmdline / ppid / PM2 app. Host-installed like
                           #   deploy/nginx; reads only `name`/`pm_id` from environ. Install + attribution recipe in its README.
scripts/release/           # Deterministic APK release gate (package id / versionCode / signing-cert
                           #   SHA-256 / APK SHA-256), installer-page renderer, and the single atomic
                           #   publish operation. See docs/plans/2026-08-10-tv-apk-distribution.md
scripts/marketing/         # Local-only: seed a synthetic demo tenant + capture the homepage product
                           #   shot. Both fail closed (non-local DB / missing password).
                           #   See web/public/product/README.md
e2e-tests/                 # 15 Playwright spec files (01-auth through 15-comprehensive-integration)
docs/agents-architecture.md          # Discipline patterns extracted from shift-agent
docs/agents-mcp-server-design.md     # MCP server module sketch (read-only v1)
tasks/feature-backlog.md   # Long-lived parking lot for evaluated/deferred ideas
backlog.md                 # P0-P4 active backlog with status + effort estimates
```

## Display Clients

**Electron** (`display/`): Desktop app for Windows/macOS/Linux. Webpack + TypeScript. Packages via electron-builder. Packaged display clients configure OS auto-start, use Electron `powerSaveBlocker` to prevent display sleep, and can run an admin-triggered `update` fleet command through `electron-updater` when the feed host is in `DISPLAY_UPDATE_FEED_ALLOWLIST`. Production update rollout still requires signed display artifacts on the allowlisted HTTPS feed before operators send the update command; verify the signing/verification story for each target, especially Linux/AppImage, before enabling a live rollout.

**Android TV**: Extracted to standalone repo (`vizora-tv`). Capacitor 6 + Vite + TypeScript. See [github.com/Trivenidigital/vizora-tv](https://github.com/Trivenidigital/vizora-tv).

Customers install it by sideload from two permanent URLs — `https://vizora.cloud/tv` (static installer page) and `https://vizora.cloud/downloads/vizora-display.apk`. Both are served directly by host nginx from `/var/www/vizora/`, **not** by the Next.js app: a Next route would force a full `web` rebuild to change a version string, and that build has OOM'd the prod VPS. Never publish an APK by hand — `scripts/release/publish-display-apk.sh` runs the identity/signing gate and deploys the APK, the displayed version and the displayed hash as one operation, and refuses while the approval gates in `deploy/tv/release.json` are open. Read `docs/plans/2026-08-10-tv-apk-distribution.md` before touching any of it.

**Mobile Companion**: Extracted to standalone repo (`vizora-mobile`). Expo 54 + React Native 0.81 + TypeScript. Management app (NOT a display client). See [github.com/Trivenidigital/vizora-mobile](https://github.com/Trivenidigital/vizora-mobile).

## Production Deployment

PM2 via `ecosystem.config.js`: middleware runs 2 instances in cluster mode, realtime runs single instance (WebSocket state consistency), web runs single instance. All have memory limits, exponential backoff restart, and graceful shutdown.

**Use the guarded wrapper for application deploys** — it resolves and prints the
exact target set and the exact command, refuses anything outside the
`app-service` class, and mutates via the ecosystem file with an exact `--only`
selector — so `env_production` is genuinely applied and cron entries that merely
exist in the file cannot be started:

```bash
npx tsx scripts/ops/pm2-guard.ts app-reload --env production --dry-run   # prove first
npx tsx scripts/ops/pm2-guard.ts app-reload --env production
```

The raw ecosystem-wide command below still works, but the wrapper deliberately
does **NOT** run it — the wrapper adds an exact `--only` selector first. Without
that selector the command reloads **all 18 apps**: on 2026-08-12 it started
`ops-db-maintainer` (real VACUUM on prod) and re-registered a deliberately
deleted cron entry.

```bash
pm2 reload ecosystem.config.js --env production   # never `pm2 restart all` / `reload all`
```

Without the flag PM2 applies each app's default `env` block, which sets
`NODE_ENV: 'development'` — on 2026-08-12 that put all three services into
development mode in production, skipping both boot validators and exposing
Swagger publicly at `/api/v1/docs`. **`curl https://vizora.cloud/api/v1/docs`
returning 200 instead of 404 is the cheapest tell that a restart selected the
wrong environment** — check it after every reload.

### The verification rule these two lessons share

Twice in one session a green signal turned out to be evidence of nothing:

- `npx tsc --noEmit` in `middleware/` exits 0 while type-checking **zero files** (see
  "Known Test State" → TypeScript). A command exiting 0 is not evidence until you have
  established that it exercised the intended code.
- `GET /api/v1/health/ready` returning **200** is not readiness. It answers 200 while
  reporting `status=degraded`, and it reports `degraded` for the first seconds after a
  reload — so a verification run started too early reads a healthy deploy as a regression.

Same rule, two shapes: **a signal is only evidence once you have established what it
actually measured.** Before trusting a check — especially one about to gate a rollback,
a merge, or a claim in a report — ask what it would look like if it were measuring
nothing, and confirm you are not looking at that. Where it is cheap, make the check
prove its own reach (`--listFiles`, a required consecutive-success count, a control
input that MUST fail).

### Wait for readiness to STABILIZE before running deploy-verify

**Never run `scripts/deploy-verify.sh` immediately after a reload.** Run the gate first:

```bash
npx tsx scripts/ops/await-readiness-cli.ts          # exit 0 = stabilized, exit 1 = rollout failure
bash scripts/deploy-verify.sh > /tmp/deploy-verify.post.txt 2>&1 || true
diff /tmp/deploy-verify.pre.txt /tmp/deploy-verify.post.txt
```

Why: on 2026-08-22 a clean middleware-only deploy was verified straight after the
reload and reported `FAIL GET /api/v1/health/ready -> 200 status=degraded` against an
`ok` baseline. That is textbook "a check that newly fails", which this runbook —
correctly — calls a rollout failure. **It was not one.** The process had ~10s uptime;
a direct query returned `ok`, and a re-run once warm gave 0 failures with the diff
reduced to the commit line. So reload-then-verify manufactures the exact signal you
are told to roll back on.

The gate requires **3 CONSECUTIVE** `status=ok` samples inside a bounded timeout
(defaults 3 / 120s / 3s interval; `--consecutive`, `--timeout-ms`, `--interval-ms`).
A single `ok` is not enough — readiness can flap through `ok` during warm-up, so any
non-ok RESETS the run. This weakens nothing: **failing to stabilize before the timeout
is itself a rollout failure**, and the exit code says so. It only stops the clock
starting too early. Do not replace it with a fixed `sleep` — that is simultaneously too
long on an idle box, too short on a loaded one, and silently passes a service that
never becomes ready.

`pm2 restart <app>` / `reload all` reuse PM2's *stored* env and do NOT re-read
the ecosystem file, so their outcome depends on how the process was last
started. Full procedure + the `env_production` coverage invariant (enforced by
`scripts/ops/ecosystem-env-coverage.test.ts`):
`docs/plans/2026-08-12-b2-canonical-pm2-procedure.md`.

## Swagger Docs

Available at `http://localhost:3000/api/v1/docs` in development mode only.

## Known Test State

> Numbers below were re-validated 2026-08-03 (middleware + web + ops). **Verify with a fresh run before relying on a specific number** — the codebase is actively gaining tests. See `docs/plans/2026-05-09-test-results.md` for the full report.

- **Middleware**: **3760 / 3760 tests pass** across **179 / 179 suites**, 1 snapshot, 0 fail (re-measured 2026-08-22 on `d2dbaf1e`).
- **Realtime**: **554 / 554 tests pass** across **19 / 19 suites** (re-measured 2026-08-22 on `d2dbaf1e`). The historical Prisma-generate-in-test-env issue NO LONGER REPRODUCES.
- **Web**: **1167 / 1167 tests pass** across **113 / 113 suites**, 0 skipped (verified 2026-08-03).
- **Ops scripts**: **720 / 720 tests pass** via `pnpm test:ops` (node:test + tsx) — verified 2026-11-23.
  Note `pnpm test:ops` runs under tsx, which strips types without checking them, and CI's
  `typecheck` job covers only `display` while `lint` covers only `middleware/src` + `realtime/src`.
  `scripts/` **is** now type-checked in CI by TWO configs, both in the `test` job:
  `pnpm typecheck:ops` (`scripts/tsconfig.json`) and `pnpm typecheck:release`
  (`scripts/release/tsconfig.json`). Both run after `nx build @vizora/database` — the
  middleware validator that `scripts/ops` imports needs that package resolvable.
  The release gate needs its own config because `typecheck:ops` checks `*.ts` only
  while the gate's two executables are `.mjs`; that config adds `allowJs` + `checkJs`
  **scoped to `scripts/release/`**, since enabling them globally would drag in ~17
  unrelated one-off `.js`/`.mjs` helpers. The `.mjs` files carry JSDoc types rather
  than being converted to `.ts` — `publish-display-apk.sh` invokes them by exact
  filename. Remaining exclusions: `**/*.spec.ts` (jest globals), `scripts/seed-production.ts`
  (broken against the current schema — it writes `Plan.monthlyPrice`/`yearlyPrice`, which
  do not exist), and the single strict flag `useUnknownInCatchVariables` in the release
  config (satisfying it would mean rewriting 10 `catch` bodies in the publish gate;
  every other strict check, `noImplicitAny` included, is on).
  **Locally you must run `prisma generate` + `nx build @vizora/database` first** — `packages/database/dist`
  is gitignored, so a fresh clone reports module-resolution errors rather than real ones.
- **Aggregate**: 4517+ unit/integration tests passing, **ZERO failures**.
- **TypeScript**: **`npx tsc --noEmit` in `middleware/` is a NO-OP — do not use it as a gate.**
  `middleware/tsconfig.json` is a solution-style config (`files: []`, `include: []`, one project
  reference), so it type-checks **zero source files** and exits 0 unconditionally. Verified with
  `tsc --noEmit --listFiles | grep -c middleware/src` → `0` (2026-08-22). This was cited as a
  passing gate for a long time; every such claim was a vacuous green.
  The checks that DO cover middleware types: `npx nx build @vizora/middleware` (webpack + ts-loader)
  and ts-jest on the unit specs. Use those. `tsconfig.app.json` is the config with real `include`,
  so `npx tsc --noEmit -p middleware/tsconfig.app.json` is a genuine check — but note it reports
  pre-existing repo-wide errors, so it is not currently a clean gate either.
  Realtime + web are covered via ts-jest.
- **Playwright (E2E)**: 24 spec files in `e2e-tests/`. Post-2026-05-09 fix (mass `/api/` → `/api/v1/` + h1 copy regex updates), estimated >90% pass rate. ~26 remaining failures concentrated in 9 specs (heaviest: 16-billing); see `docs/plans/2026-05-09-playwright-results.md`. Critical-path flows verified.
- **Display**: Jest unit coverage exists for Electron main/preload/device/cache/renderer helpers and is CI-gated via `pnpm --filter @vizora/display test:ci`; display typecheck/build are gated via `pnpm --filter @vizora/display typecheck` and `pnpm --filter @vizora/display build`. Real-device walkthrough is still required per release.
- **Builds**: All 3 services compile via `npx nx build @vizora/{middleware,web,realtime}`; Electron display compiles via `pnpm --filter @vizora/display build`. `web` may need `NODE_OPTIONS="--max-old-space-size=4096"` on memory-constrained dev machines.

**API smoke test**: `bash scripts/smoke/api-critical-path.sh` probes 12 critical endpoints in <30 seconds; verified 12/12 pass against local stack 2026-05-09.

## Support Agent System

Developer-facing Claude Code workflow that turns support requests into code changes.

**Usage:** `/support "description of the issue"`

**Workflow:** classify → locate code → generate plan → **developer approval** → implement with git commits → verify

**Components:**
- **Skill:** `.claude/skills/support-agent/SKILL.md` — orchestration logic with Level 3 reference files
- **Subagents:** `.claude/agents/request-analyzer.md`, `code-scout.md`, `plan-writer.md` — read-only specialists
- **Slash command:** `.claude/commands/support.md` — entry point

**Constraint:** Never auto-implements. Every change requires explicit developer approval before any code is written.

## Content Validator Agent

Automated deployment readiness checker. Runs 30 validation rules across content, displays, schedules, and storage.

**Usage:** `/validate [scope] [--token TOKEN] [--base-url URL]`

**Workflow:** health check → authenticate → run validators in parallel → generate readiness report (READY / DEGRADED / NOT READY)

**Components:**
- **Skill:** `.claude/skills/content-validator/SKILL.md` — orchestration with Level 3 reference files
- **Scripts:** `.claude/skills/content-validator/scripts/` — 5 TypeScript validation scripts (zero deps, read-only)
- **Subagents:** `.claude/agents/{infra-checker,content-auditor,display-inspector,schedule-analyzer,report-compiler}.md`
- **Slash command:** `.claude/commands/validate.md` — entry point
- **Rules catalog:** `.claude/skills/content-validator/validation-rules.md` — 30 rules (10 critical, 14 warning, 5 info)

**Constraint:** Read-only. Scripts only use GET requests. No data is ever modified. No AI API costs.

## Autonomous Operations System

8 PM2 cron-managed agents providing 24/7 monitoring, auto-remediation, alerting, and a dead-man triad.

> **Keep this table aligned with `ecosystem.config.js`** when adding/removing PM2 entries under the `ops-*` namespace.

**Scripts:** `scripts/ops/` — agent scripts + shared library in `scripts/ops/lib/` (state, alerting, types, api-client)

| Agent | Schedule | Responsibility |
|-------|----------|---------------|
| health-guardian | Every 5min | Service health, PM2 restarts, memory monitoring; pings `HEALTHCHECKS_HEALTH_GUARDIAN_URL` on success (external dead-man). **Restarts key ONLY off loopback probes; the public edge is alert-only (`edge-unreachable` incidents).** `WEB_URL` is the public origin (`https://vizora.cloud`), so probing it sent every check through nginx+TLS and turned edge faults into `pm2 restart vizora-web` — which cannot fix them (fired 2026-08-15T06:20:07Z in a deploy window). `lib/probe-targets.ts` substitutes `http://127.0.0.1:<port>` for any non-loopback service URL; **only `WEB_URL` becomes the edge** (it is the public origin by definition — any other non-loopback value is substituted and logged as NOT WATCHED). `ServiceDef.probeRemediable` then blocks pm2 for a non-loopback PROBE — on the `service-down` path **only**. The two `pm2 jlist` sites (errored/stopped, high memory) are deliberately ungated: PM2's own view of a crashed or bloated process is local authoritative evidence with no edge component, so restarting is correct or neutral. Each edge path is attributed to the service that backs it (`/`→web, `/api/v1/health/ready`→middleware) and is **skipped when that service is locally unhealthy**, so the alert fires only when the local service backing the failing path is healthy — without this, a middleware outage filed a false `edge-unreachable` sending the operator to nginx. All paths skipped → `no-verdict`; a partial pass never resolves an open incident. Alert fires only on the open transition (§12b), and the incident carries the honesty note that a VPS self-probe sees nginx/TLS/config faults but **not** external DNS/firewall reachability (backlog B5). When the watch is disabled by config, an open `edge-unreachable` is closed rather than left pinning ops-state CRITICAL. Dead-man heartbeat excludes `edge-unreachable` + `tv-download-surface` — off-box findings must not read as "the agent is broken" — while the exit code still counts them. **A probe TIMEOUT is not a crash and does not earn an immediate restart.** A listening-but-slow process and a dead one are identical at the socket, but only one is fixed by `pm2 restart` — and restarting the other spends the CPU it is already short of. In the 2026-08-19..23 prod window ALL 6 UNHEALTHY verdicts were `AbortError` timeouts and 0 were ECONNREFUSED, so all 5 restarts hit a live listener; they read as successful because the box recovered on its own (19:02 timeout → restart → 19:05 answering in 199ms). The discriminator is PERSISTENCE, not the observation, so a timeout needs `GUARDIAN_TIMEOUT_RESTART_THRESHOLD` (default 3) consecutive cycles before pm2 — a real hang is still recovered, ~10 min later. The incident is raised on the FIRST timeout at severity `warning`, so nothing is hidden; only the pm2 action waits. `unreachable`/`http-error`/`asset-failure`/unclassifiable all restart immediately as before — the classifier **fails toward remediation**. The web asset probe propagates its own aborts (`lib/web-assets.ts` → `kind`) because web makes up to 3 bounded fetches per cycle and is the service MOST exposed to starvation; stamping those as broken-build would leave it unprotected. **The streak lives in its own single-writer file** (`logs/health-guardian-timeout-streaks.json`, `lib/timeout-streaks.ts`), NOT in `ops-state.json` — putting it there made a hung service unrecoverable whenever the shared file could not be read, which happens three ways: the 5s lock timeout (seven cron agents contend for it, worst on a starved box), an unparseable file, and `MAX_INCIDENTS=200` front-eviction. The guardian is `instances: 1` + `fork` + `autorestart: false`, so it is a single non-overlapping writer and the sidecar needs no lock, only an atomic rename. Entries older than 15 min (3 cron intervals) are discarded, so a stale streak cannot make an unrelated blip restart immediately. An ABSENT file is a legitimate first run (streak 0); a PRESENT but unreadable one is `degraded` and makes a timeout restart-eligible — fail toward remediation. `Incident.consecutiveTimeouts` remains the operator-visible copy only. `GUARDIAN_TIMEOUT_RESTART_THRESHOLD=1` is the manual override, and a failed `ops-state.json` write logs `STATE PERSIST FAILED` + exits 2 + fail-pings the dead-man. **The sidecar rescues the RESTART decision, not escalation** — `previousAttempts` still reads `Incident.attempts` from `ops-state.json`, so under a *persistently* unwritable shared file the guardian restarts at the threshold and then every cycle after, never reaching `escalated`. That is fail-OPEN and matches the pre-2026-08-23 behaviour, so it is the right direction, but do not write "state loss is fully handled" in a runbook. Note also that the `degraded` branch bypasses the configured threshold as well as the streak: an unreadable sidecar restarts on cycle 1 even if an operator set the threshold to 10, because an unknown streak cannot honour a threshold. Both are self-limiting — the degraded read writes a fresh file through the same atomic rename, so it is a one-cycle state unless the filesystem itself is gone. **The dead-man is severity-blind by design — never exclude `warning` from `deadManFound`** to match the sub-threshold severity: a service parked below the threshold would then ping SUCCESS forever while half unavailable. Decision logic is in `lib/probe-failure.ts`. Also probes the customer APK install surface when `TV_DOWNLOAD_MONITOR_ENABLED=true` (default off) |
| content-lifecycle | Every 15min | Archive expired/orphaned content, storage monitoring. **Archiving stops delivery** — `isDeliverable` (`packages/database/src/lib/effective-content.ts`) drops non-active content from playlist items AND layout zones — so the orphan archive is guarded by an invariant: *content referenced by any valid reference must never become archive-eligible because the reference query was truncated, or because a reference TYPE was never considered.* Three layers, none redundant: (1) `checkOrphanedContent` is called ONLY from inside `if (counters.contentScanComplete)` — #353 gated incident *resolution* on that flag but left the write unconditional, and the boundary is exact at **501 entities** (`getAllScan` compares `items.length === meta.total`) with `/playlists` ordered `createdAt: 'desc'`, so truncation drops the OLDEST playlists — the ones most likely to hold >30d content; (2) every candidate is re-read with `GET /content/:id` immediately before its archive and refused if it carries `playlistItems` — untruncatable by construction, and it shrinks the stale window from the whole run to one request; (3) layout `metadata.zones[].contentId` and `Content.replacementContentId` join the reference set, neither being visible through `CONTENT_LIST_SELECT`. **Do NOT "fix" a truncation report by raising the page-walk cap** — it re-arms the same defect at the new number and does nothing for (3); the durable fix is the server-side `GET /content/orphan-candidates` (backlog K21). Incident clearing is per-CHECK **and per-ITEM**: coverage keys say whether a check ran, but inside a check that DID run, a candidate skipped **without evidence** — its confirm read threw, or it fell past `MAX_ARCHIVE_CANDIDATES_PER_RUN` and was never read — used to clear its own stale `orphaned_content` by simple non-re-raise (K25). Those ids are now added to `currentIncidentIds`, which holds the incident open without fabricating one, and are counted + logged per run. **Skips that carry evidence (`playlistItems` / `isGlobal` / named as another item's replacement) must keep resolving** — treating every skip as blind turns `orphaned_content` into a type that only accumulates, and a test pins each direction. `checkExpiredContent` is deliberately NOT gated (its predicate reads only the item's own fields) and is separately a **dead no-op** — `CONTENT_LIST_SELECT` omits `expiresAt` (K22). The agent is org-scoped to its own principal, so on prod it manages "E2E Test Org" only, not customer content (K23) |
| fleet-manager | Every 10min | Offline display detection, ping reconnect, error reset. **Incident clearing is gated on a COMPLETE scan** — it fetches via `getAllScan` and keeps the `complete` verdict, then sweeps with `resolveNotReraisedForTypes` over the six types it can raise (`display_offline`, `display_offline_persistent`, `display_error`, `cluster_offline`, `no_content`, `scan-truncated`). It used to fetch via `api.getAll`, which is that same call with `complete` **discarded**, and sweep with the non-coverage-aware `resolveNotReraised`: past the 500-entity cap the displays the walk never retrieved were never examined, yet every prior incident against them resolved by simple non-re-raise — a screen dark for a week reading as recovered, `display_offline_persistent` and `cluster_offline` included (K27). A truncated run resolves NOTHING and files an **info**-severity `scan-truncated` that is deliberately excluded from `issuesFound`, so a legitimately-large tenant does not sit at exit 1 forever; **do NOT "fix" that finding by raising the page-walk cap** — it re-arms the identical defect at the new number. The fetch-failure early return is a *separate* guard (exit 2, no state write, no `lastRun` stamp) and covers a different case: the fetch throwing, not the fetch stopping short. There is deliberately **no** K25-style per-ITEM unexamined set — every predicate reads fields already on the fetched display, and a failed ping or error-reset PATCH is a failed *remediation* that still raises the incident; the one deliberate drop, `isDisabled`, is evidence-bearing and must keep resolving (#259) |
| schedule-doctor | Every 15min | Deactivate broken schedules, coverage gaps. **Incident clearing is gated on a COMPLETE scan AND per-ITEM**, the same two axes as content-lifecycle. `scanComplete` (from `getAllScan` over `/schedules` + `/displays` + `/playlists`, measured on the RAW scans before the `isDisabled` filter) gates the `resolveNotReraisedForTypes` sweep over the five types it raises; a truncated run resolves nothing and files an **info** `scan-truncated` excluded from `issuesFound` — **do not "fix" that by raising the page-walk cap**, it re-arms the defect at the new number. But completeness says every entity was RETRIEVED, never that every retrieved entity was EVALUATED: two skips inside the checks reached no verdict and cleared their own incidents by simple non-re-raise (K24) — an `endDate` that will not parse, and a playlist whose item count could not be determined. Those schedule ids are now folded into `currentIncidentIds`, holding the prior incident open without fabricating one, and are counted + logged per run. **Skips that carry evidence must keep resolving** — `isActive === false`, an absent `endDate`/`playlistId`, a `displayId` present in the fetched set, a `playlistId` naming a playlist that (under a complete scan) does not exist, and an operator-disabled display (#259); a test pins each direction, because "any skip blocks resolution" makes these types accumulate forever. The item-count chain reads `itemCount` then `items.length`: it used to read `_count.items` FIRST, which `PlaylistsService.findAll` **never sends** (it selects `_count: { schedules }`) — the dead-typed-field shape of K22, harmless only because the next element was real. **Known false positive, NOT fixed (K28)**: `displayIds` is built from the disabled-FILTERED display list, so check 2 calls a schedule targeting a merely-disabled display an orphan and auto-deactivates it |
| ops-reporter | Every 30min | Aggregate status, Slack/email alerts, dashboard update |
| ops-watchdog | Every 15min | Detects when other ops agents stop firing past per-agent SLA (3× cron interval). Slack alert on stale. Internal dead-man — catches what `HEALTHCHECKS_HEALTH_GUARDIAN_URL` can't (one-agent-stuck vs whole-VPS-down). |
| db-maintainer | Daily 3am | PostgreSQL VACUUM ANALYZE, `alert_rule_fires` prune, Redis reporting, size-based log retention, optional backup. **Failures are real incidents** — before 2026-08-12 it hardcoded `issuesFound: 0` and exited 0 while every VACUUM failed. Exit code: `info`-only → 0, any `warning`/`critical` → 1, fatal → 2 (a permanent `info` finding like the missing host `redis-cli` must not manufacture a daily false failure). **`pm2 flush` has been removed** — the bare form truncates every PM2 app's logs, so DB maintenance was destroying the other services' diagnostic history daily. Size is bounded by `scripts/ops/lib/log-retention.ts`, which trims oversized files in `logs/` to their most recent bytes and never empties one. Do not reintroduce a flush of any shape — emptying is the wrong primitive (two source-scan tests enforce this). Uses PHYSICAL table names (`devices`, `users` — Prisma `@@map`s them) and asserts they exist before vacuuming |
| config-drift-detector | Hourly | **Read-only.** Detects when a *healthy* service can no longer be recreated from its persisted config. Compares effective config vs what a fresh process would consume, and runs each service's own boot validators against the fresh-start config. Also runs one **separate ops-agent credential control** (added 2026-08-15, scope `ops-agents`): resolves `OPS_EMAIL \|\| VALIDATOR_EMAIL` + `OPS_PASSWORD \|\| VALIDATOR_PASSWORD` exactly as the credentialed ops agents do, on each side independently — runtime = PM2 stored env over the `.env` at the running agent's **`pm_cwd`**; restart = the ops app's ecosystem `env_production` over the `.env` at the ecosystem-derived cwd (same zero-state model as the services). Reports HIGH when the persisted config cannot reproduce the pair the agents authenticate with, HIGH when `pm_cwd` and the ecosystem cwd disagree (running agents and a restart read different files), CRITICAL when neither path resolves a pair, and an `info` "unobservable" finding when a source could not be read — an unreadable `.env` is never reported as an absent pair. Samples the first of `ops-fleet-manager`/`ops-schedule-doctor`/`ops-content-lifecycle`/`ops-reporter` with a readable `pm2_env` that agrees across both `pm2 jlist` samples. Both credential components are compared as secrets — MATCH/DRIFT tokens only. Losing the pair FATALs fleet-manager/schedule-doctor/content-lifecycle; ops-reporter only skips its dashboard sync. Never repairs (`issuesFixed` is always 0), never restarts, never writes a config file. **Exit code: `info`-only → 0, any `warning`/`critical` → 1** (same rule as db-maintainer). Gated by `CONFIG_DRIFT_DETECTOR_ENABLED`, default off |

**State:** `logs/ops-state.json` — shared state file with incidents and remediation audit trail. Read/write through `scripts/ops/lib/state.ts` (file-locked: `readOpsState` acquires, `writeOpsState` releases — every reader MUST pair with a writer).

**Dashboard:** `GET /api/v1/health/ops-status` — Redis-cached ops status for web dashboard at `/dashboard/ops`. Prefer this over reading `ops-state.json` directly from new callers.

**Design:** `docs/plans/2026-02-28-autonomous-ops-design.md`

## MCP Server

`middleware/src/modules/mcp/` — Vizora's Model Context Protocol server. Read-only tool surface that agents (Vizora-internal cron, Claude Code subagents, future Hermes sidecar, eventually customer integrations) call instead of hitting per-domain REST endpoints.

**Endpoints:**
- `POST /api/v1/mcp` — MCP transport (JSON-RPC over HTTP). Bearer-token auth.
- `GET  /api/v1/mcp` — MCP transport SSE leg.
- `POST /api/v1/admin/mcp-tokens` — issue token (super-admin only). Returns plaintext bearer ONCE.
- `GET  /api/v1/admin/mcp-tokens` — list tokens (no plaintext).
- `DELETE /api/v1/admin/mcp-tokens/:id` — revoke (idempotent).

**Tools today:**
- `list_displays` — paginated, scope `displays:read`, optional status filter. (PR #42)
- `list_open_support_requests` — paginated, scope `support:read`, returns triage candidates as **structural signals only** (word_count, has_attachment, message_count, age_minutes, priority, category, ai_category, org_tier). Body and PII NEVER cross the wire. Default WHERE excludes already-triaged requests (D7 reply-loop prevention).
- `update_support_request_priority` — scope `support:write`, sets priority on one request (cross-org guard via compound where).
- `update_support_request_ai_category` — scope `support:write`, sets V2 taxonomy slug. Zod-constrained to the V2 enum.
- `create_support_message` — scope `support:write`, posts an agent-authored comment. Author identity comes from the bearer-token context, content capped at 2000 chars.
- `list_onboarding_candidates` — **platform-scope** read tool, scope `customer:read`. Returns onboarding candidates across ALL orgs as structural signals only (tier, days_since_signup, milestone_flags, nudges_sent). NEVER returns org name, admin email, or billing detail. Requires a platform-scope token (`organizationId IS NULL` in `mcp_tokens`); per-org tokens are rejected with INVALID_INPUT. Used by the customer-lifecycle Hermes shadow skill.
- `mark_onboarding_nudge_sent` — **platform-scope** write tool, scope `customer:write`. Sets `dayN_NudgeSentAt` on one org's onboarding row. Use this only if the nudge was sent through some path other than `send_lifecycle_nudge_email`.
- `auto_complete_org_onboarding` — **platform-scope** write tool, scope `customer:write`. Closes the lifecycle nudge loop for stale (>30d) signups. Idempotent.
- `send_lifecycle_nudge_email` — **platform-scope** write tool, scope `customer:write`. Sends a templated nudge email to one org's admin. Server picks subject + body from a hardcoded table — agent supplies only `nudge_key`. Server-gated by `LIFECYCLE_LIVE` / `LIFECYCLE_TEST_EMAILS`; defaults to dry-run. Pre-checks `dayN_NudgeSentAt` for dedup; marks-sent on success. Recipient addresses NEVER appear in the response or audit log in plaintext (sha256 hashes only).
- `log_shadow_row` — **platform-scope** write tool, scope `shadow:write`. Server-side safe append for Hermes shadow agents' JSONL audit logs. Replaces the previous shell `echo >> file` pattern that smaller LLMs misused (truncated with `>` instead of `>>`, hallucinated timestamps, pasted placeholder run_ids). Agent supplies `log_name` (allowlisted enum: `vizora-{support-triage,customer-lifecycle}-{shadow,live}`) and `fields` (JSON object); server prepends `timestamp` + `run_id` and atomic-appends. Max 4096 bytes per row (PIPE_BUF). Path-traversal-safe via Zod enum + service-side allowlist + normalize() check.

**Token shapes:**
- **Per-org token** (`organizationId` is a real org id) — for agents that operate on one org's data. Used by all the `displays:*` and `support:*` tools. The data-access methods compound their WHERE clauses with the token's org id, so the token can never see other orgs' data.
- **Platform-scope token** (`organizationId IS NULL`) — for cross-org agents like customer-lifecycle and the future agent-orchestrator. Per-org tools reject these with INVALID_INPUT (`requireOrgScope` helper). Platform-scope tools require these (the inverse check in the tool handler). Issued via `McpTokenService.issue({ organizationId: null, ... })`.

**Hermes Agent runtime (prod VPS):**
- Installed at `/usr/local/lib/hermes-agent`, command at `/usr/local/bin/hermes`.
- Config: `/root/.hermes/config.yaml` (mcp_servers.vizora pointing at `https://vizora.cloud/api/v1/mcp`).
- Secrets: `/root/.hermes/.env` (chmod 600) — `OPENROUTER_API_KEY`, `VIZORA_MCP_TOKEN`, `VIZORA_MCP_BASE_URL`.
- Gateway: `systemd` unit `hermes-gateway.service` (active) — required for cron jobs to fire.
- Skills repo: `hermes-skills/<skill-name>/SKILL.md` — git-tracked, scp'd to `/root/.hermes/skills/` on deploy.

**Hermes-driven agents (state):**
- `vizora-support-triage` — **shadow mode** in cron `*/5 * * * *`. Reads via MCP, scores, appends `/var/log/hermes/vizora-support-triage-shadow.jsonl`. Live-mode skill (`SKILL-live.md`) is built and committed but NOT deployed; cutover is a one-line SCP after the gate below clears.
- `vizora-customer-lifecycle` — **shadow mode** in cron `*/30 * * * *`. Calls `list_onboarding_candidates` (platform-scope), picks template per org via heuristic-matching prompt, appends `/var/log/hermes/vizora-customer-lifecycle-shadow.jsonl`. PM2 cron `agent-customer-lifecycle` is the source of truth (currently dry-run because `LIFECYCLE_LIVE` is unset on prod). Live-mode skill (`SKILL-live.md`) is built and committed but NOT deployed; cutover is a multi-step procedure documented below.

**Agent migration roadmap (Hermes-first rule)**

Inventory of `scripts/agents/*.ts` and their migration status:

| Agent | Lines | State | Migration plan |
|-------|-------|-------|----------------|
| support-triage | 306 | LIVE (PM2 cron, every 5 min) | **Migrated to Hermes shadow.** Cutover gated on shadow-data review. |
| customer-lifecycle | 463 | LIVE (PM2 cron, every 30 min). Currently dry-run on prod (`LIFECYCLE_LIVE` unset). | **Migrated to Hermes shadow + write tools shipped.** Read tool: `list_onboarding_candidates`. Write tools: `mark_onboarding_nudge_sent`, `auto_complete_org_onboarding`, `send_lifecycle_nudge_email`. Live skill: `SKILL-live.md` written, NOT deployed. Cutover playbook documented above (multi-step: scp + token-scope + PM2 stop + LIFECYCLE_LIVE flip). |
| billing-revenue | DELETED | Scaffold removed; never implemented. | When implemented, build as `hermes-skills/vizora-billing-revenue/SKILL.md` per Hermes-first rule. |
| content-intelligence | DELETED | Scaffold removed; never implemented. | When implemented, build as `hermes-skills/vizora-content-intelligence/SKILL.md`. |
| screen-health-customer | DELETED | Scaffold removed; never implemented. | When implemented, build as `hermes-skills/vizora-screen-health/SKILL.md`. The `list_displays` MCP tool already exists; only `create_customer_incident` write tool needed. |
| agent-orchestrator | DELETED | Scaffold removed; never implemented. | **Hermes IS the orchestrator runtime** — use its built-in `delegate_task` tool to coordinate per-family skills, don't write a custom loop. |

The four scaffolds above were gated-off no-op shells that registered idle PM2 cron processes on every deploy; they were deleted as part of the Hermes-first cleanup. Their PM2 entries are gone from `ecosystem.config.js`. If any of these capabilities is intentionally chosen to be built without Hermes, re-add the file + PM2 entry alongside an ADR explaining why the Hermes-first default was overridden.

**Cutover playbook for support-triage (Hermes shadow → live)**

Gate before swapping `SKILL.md`:
1. ≥ 7 days of shadow data accumulated in the JSONL.
2. Run `npx tsx scripts/agents/compare-hermes-vs-heuristic.ts` from the VPS. Require:
   - ≥ 50 tickets scored
   - ≥ 80% priority agreement vs DB priority
   - Avg disagreement rank-distance ≤ 1.0
3. Sign-off from Sri (the Hermes-first rule applies; the cutover decision still goes through him).

Cutover (when gate clears):
```bash
# Promote live skill on VPS
scp hermes-skills/vizora-support-triage/SKILL-live.md \
    root@vizora.cloud:/root/.hermes/skills/vizora-support-triage/SKILL.md
# Hermes auto-reloads skill content on each cron firing — no daemon restart needed
```

Rollback (if anything goes wrong):
```bash
scp hermes-skills/vizora-support-triage/SKILL.md \
    root@vizora.cloud:/root/.hermes/skills/vizora-support-triage/SKILL.md
```

The PM2 cron `agent-support-triage` continues to run as a safety net throughout — decommission it (`pm2 delete agent-support-triage`) only after Hermes-live has run for ≥ 14 days without incident.

**Cutover playbook for customer-lifecycle (Hermes shadow → live)**

This cutover is more involved than support-triage because it touches the outbound email path. **Customer-visible.** Don't proceed without explicit Sri sign-off.

Gate before swapping `SKILL.md`:
1. ≥ 7 days of shadow data accumulated in `vizora-customer-lifecycle-shadow.jsonl`.
2. Run `npx tsx scripts/agents/compare-lifecycle-hermes-vs-heuristic.ts` from the VPS. Require:
   - ≥ 50 per-org decisions logged
   - ≥ 80% template agreement vs PM2 mark-sent records (acknowledging the script's "PM2 mark-sent reflects sent, not suggested" caveat)
   - Zero malformed JSONL rows
3. Sri sign-off on the comparison report.
4. Independent confirmation from the user that prod's SMTP setup (Resend) and `EMAIL_FROM` / `APP_URL` env vars are set correctly — Hermes inherits them via the MCP server side, but a misconfigured From: address will go out to real customers.

Cutover sequence (run AS A SINGLE BLOCK — do not pause between steps):

```bash
# 1. Promote live skill on VPS
scp hermes-skills/vizora-customer-lifecycle/SKILL-live.md \
    root@vizora.cloud:/root/.hermes/skills/vizora-customer-lifecycle/SKILL.md

# 2. Expand the shadow token's scope to include customer:write
ssh root@vizora.cloud 'docker exec -i vizora-postgres psql -U postgres -d vizora <<SQL
UPDATE mcp_tokens
SET scopes = ARRAY[\$\$customer:read\$\$, \$\$customer:write\$\$]
WHERE name = \$\$hermes-customer-lifecycle-shadow\$\$ AND "revokedAt" IS NULL;
SQL'

# 3. Stop the PM2 cron (Hermes is now the writer; PM2 staying on would race the dedup)
ssh root@vizora.cloud 'pm2 stop agent-customer-lifecycle && pm2 save'

# 4. Flip LIFECYCLE_LIVE on (server-side gate that until now kept emails dry-run)
ssh root@vizora.cloud 'echo "LIFECYCLE_LIVE=true" >> /opt/vizora/app/.env && pm2 reload vizora-middleware --update-env'
```

After cutover, watch the next 2-3 cron firings closely:
- `tail -F /var/log/hermes/vizora-customer-lifecycle-live.jsonl` — every entry should have a `tool_result` for nudge/auto-complete actions.
- `docker exec vizora-postgres psql -U postgres -d vizora -c "SELECT \"agentName\", tool, status, \"errorCode\" FROM mcp_audit_log WHERE \"agentName\" = 'hermes-customer-lifecycle' ORDER BY \"createdAt\" DESC LIMIT 20;"` — `status='success'` for every row.
- Watch the Resend dashboard for actual delivery — the first hour is when SMTP issues surface.

Rollback (one-line emergency revert if anything goes wrong):

```bash
# Restore shadow skill — Hermes stops writing immediately on next firing
scp hermes-skills/vizora-customer-lifecycle/SKILL.md \
    root@vizora.cloud:/root/.hermes/skills/vizora-customer-lifecycle/SKILL.md

# Stop emails immediately
ssh root@vizora.cloud 'sed -i "/^LIFECYCLE_LIVE=/d" /opt/vizora/app/.env && pm2 reload vizora-middleware --update-env'

# Re-enable PM2 cron as the safety net
ssh root@vizora.cloud 'pm2 start ecosystem.config.js --only agent-customer-lifecycle && pm2 save'

# Optionally revoke the customer:write scope
# (server-side enforcement — even if the SKILL was wrong, this stops writes)
ssh root@vizora.cloud 'docker exec -i vizora-postgres psql -U postgres -d vizora -c \
  "UPDATE mcp_tokens SET scopes = ARRAY[\$\$customer:read\$\$] WHERE name = \$\$hermes-customer-lifecycle-shadow\$\$;"'
```

The MCP server's dedup row prevents the PM2 cron from re-sending nudges Hermes already sent during the live window — no duplicate emails.

Decommission of the PM2 cron (`pm2 delete agent-customer-lifecycle`) only after Hermes-live has run for ≥ 14 days without incident.

**Pending PRs:**
- PR-B — remaining 12 tools (display detail, content, playlists, schedules, organizations, audit).
- PR-C — Hermes sidecar `vizora_mcp_client.py` + first agent migration (`support-triage`).

**Key behaviors to know:**
- Bearer tokens are sha256-hashed; plaintext shown once at issuance, never persisted.
- `@SkipEnvelope()` on every MCP endpoint — global response envelope is bypassed so MCP JSON-RPC reaches the wire unwrapped.
- CSRF middleware exempts the entire `/api/v1/mcp` tree (bearer auth, no cookie surface).
- Per-token rate limit (default 60/min, 1000/day). In-memory; ~2× effective limit in PM2 cluster mode (documented in code).
- Audit row written to `mcp_audit_log` for every tool call (success or error). Inputs redacted via the same anchored regex `AgentStateService` uses.
- Errors map to MCP-spec codes: `NOT_FOUND` (resource missing), `INVALID_INPUT` (params bad), `UNAUTHORIZED` (token issue), `FORBIDDEN` (scope), `RATE_LIMITED`, `INTERNAL`. **Distinction matters** — `NOT_FOUND` tells agents to back off, `INVALID_INPUT` invites retry.

**Design doc:** `docs/agents-mcp-server-design.md`.

## Agent Architecture (business agents)

Reference docs added 2026-05-03 from a review of the sister project `shift-agent` (Hermes Agent runtime, 15 agents in production). Read these before designing or maintaining a Vizora business agent:

- **`docs/agents-architecture.md`** — discipline patterns: the 8 hard rules (dispatcher-first routing, identity-by-metadata, fail-closed, helper-scripts-own-IDs, templates-not-LLM-text, input sanitization, dual-source audit, hardened outbound), per-agent file shape, `safe_io` pattern, required out-of-band alerts, build order, testing stages, security posture.
- **`docs/agents-mcp-server-design.md`** — proposed Vizora MCP server module (`middleware/src/modules/mcp/`). Read-only v1 with 13 tools, token-based auth, rate limiting, audit, observability. Design only — implementation gated on a real consumer (see `tasks/feature-backlog.md`).

**Existing agent state code:** `middleware/src/modules/agents/agent-state.service.ts` (PR #32, merged 2026-04-19) — anchored secret/PII redaction, file-locking with timeout, known-family path safety, async fs/promises, manual-run enqueue. Use this for new agent state I/O — don't reimplement.

## Review Discipline

Vizora's pre-proposal sequence (drift-check + Hermes-first) is in this
CLAUDE.md under "Agent Architecture (business agents)" and "MCP Server"
— and the consolidated cross-project statement is in global
`~/.claude/CLAUDE.md §7`. For post-proposal review + ship stages, see
global §8-9.

**Vizora-specific instantiations** when global §8-9 fire:

### §8 vectors that matter
- **Hermes runtime behavior** — live skill invocation matches the
  documented contract (e.g. shadow-mode SKILL vs SKILL-live.md on the
  prod VPS at `/root/.hermes/skills/`).
- **MCP token scope** — per-org vs platform-scope. A scope inversion
  leaks cross-tenant data; verify `requireOrgScope` / platform-only
  guards on every new tool.
- **Prisma migration state** — `prisma migrate status` on prod, pending
  migrations, schema.prisma drift between branch and `main`.
- **Razorpay config** — live vs test key id, webhook subscription state
  in `mcp_audit_log` + Razorpay dashboard.
- **Email path** — SMTP / Resend sender verification, `EMAIL_FROM`
  matches verified domain, `LIFECYCLE_LIVE` gate state on prod.

### §9 runtime-state assumptions cluster around
Hermes skill files on `/root/.hermes/skills/`, MCP-token scope rows in
`mcp_tokens`, PM2 process state for `hermes-vizora-*` and ops agents,
prod `.env` values for `LIFECYCLE_LIVE` / `INTERNAL_API_SECRET` /
SMTP creds, Redis-cached pairing codes (5-min TTL).

## Backlog locations

- **`backlog.md`** (root) — active P0–P4 backlog with status, effort estimates, and roadmap
- **`tasks/feature-backlog.md`** — long-lived parking lot for evaluated/deferred ideas (each with **what / why deferred / trigger to revisit**)
- **`tasks/hermes-backlog.md`** — Hermes/Path B taxonomy-v2 backlog with the 2026-05-24 measurement gate
