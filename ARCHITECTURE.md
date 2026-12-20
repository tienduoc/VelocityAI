# Architecture

This document goes a level deeper than the [README](./README.md) on how VelocityAI is
put together — the request lifecycle, package boundaries, the AI/durability model,
the coding agent and repo-context pipeline, and the security model.

> **One deployable.** VelocityAI is a single Next.js application. The "backend" is the
> set of Route Handlers under `apps/web/app/api/**` plus the shared `@repo/trpc`
> router. Frontend, API, webhooks, and the durable-workflow endpoint all serve from
> the same origin (`https://my-ai-code-reviewer.onrender.com`).

---

## 1. High-level shape

```text
                  https://my-ai-code-reviewer.onrender.com
                                  │
   ┌───────────────┬──────────────┼───────────────┬────────────────┐
   │               │              │               │                │
 React UI     tRPC router    Route Handlers   middleware       Server Actions
 app/**       @repo/trpc     app/api/**       (auth gate)      features/**/server
   │               │              │               │                │
   └───────────────┴──────────────┴───────┬───────┴────────────────┘
                                           │
                        @repo/services  (pure domain logic)
                                           │
                        @repo/database  (Drizzle ORM)
                                           │
                                    PostgreSQL 15
```

External systems the app talks to: **OpenAI** (AI SDK), **Inngest** (durable jobs),
**GitHub App** (Octokit), the user's own **OpenAI / Anthropic / Google** key for the
coding agent, and **Resend** (email).

---

## 2. Package boundaries

| Package | Responsibility | May import |
|---------|----------------|------------|
| `apps/web` | UI, Route Handlers, server actions, AI agents, integrations (Octokit, Resend) | every `@repo/*` package |
| `@repo/trpc` | Type-safe API router, access-level procedures | `@repo/database`, `@repo/services` |
| `@repo/services` | **Pure, unit-tested domain logic** (workflow rules, deterministic review/agents) | `@repo/database` (types only) |
| `@repo/database` | Drizzle schema + Postgres client, migrations | — |
| `@repo/logger`, `@repo/eslint-config`, `@repo/typescript-config` | Cross-cutting tooling | — |

**Why AI agents live in `apps/web`, not `@repo/services`:** the live agents pull in
`@ai-sdk/openai`, `octokit`, and `server-only`, which are app-runtime concerns. The
`@repo/trpc` router can't import them (it would drag those deps across the package
boundary), so anything that runs an agent is invoked from **`apps/web`** — either an
Inngest function or a **server action**. `@repo/services` keeps *deterministic*,
model-free versions of the same logic so the business rules stay unit-testable.

---

## 3. Request lifecycles

### 3.1 A typed data call (tRPC)

```text
React component → TanStack Query → /api/trpc/<router>.<proc>
   → procedure middleware (publicProcedure | protectedProcedure | orgProcedure | …)
   → @repo/services domain logic → Drizzle → Postgres
```

The same `ServerRouter` type is imported into the browser, so the client and API can
never drift.

### 3.2 A protected page navigation

```text
Browser → middleware.ts (edge): getSessionCookie()
   ├─ no cookie  → 307 /sign-in?callbackUrl=…   (+ Cache-Control: no-store)
   └─ has cookie → NextResponse.next()          (+ Cache-Control: no-store)
        → (protected)/layout.tsx: requireAuth() does the real DB session check
```

Middleware is an **optimistic** cookie gate (no DB hit) plus a **bfcache killer** —
the `no-store` header stops the browser restoring an authenticated page after
sign-out. The layout's `requireAuth()` is the authoritative check. See
[SECURITY.md](./SECURITY.md).

### 3.3 A GitHub PR → AI review

```text
GitHub → POST /api/github/webhook  (verify x-hub-signature-256)
   → upsert pull_request row
   → enqueue Inngest "github/pull_request.review_requested"
        └─ if Inngest unreachable → run review INLINE (fallback)
   → review pipeline (features/github/review.ts):
        fetch per-file patches + commits
        → qa-reviewer (per-criterion scoring) → persist review_cycle + review_issue
        → post a comment back to the PR
   → on PR merge → refresh repo_context (the agent stays current)
```

---

## 4. Durable AI (Inngest)

Every multi-second AI task is an **Inngest function** with `step.run` checkpoints, not
a fire-and-forget request — so it survives retries, timeouts, and redeploys, and AI
calls aren't repeated unnecessarily.

| Function | Trigger | Notes |
|----------|---------|-------|
| `generate-prd` | `feature/clarification-complete` | Idempotent; never overwrites an approved PRD; `retries: 2`; `onFailure` → `clarifying` |
| `generate-tasks` | `prd/approved` | Auto-assigns by member specialty; recomputes estimate; `retries: 2` |
| `generate-tasks-on-failure` | `inngest/function.failed` | Reverts feature to `prd_ready` on failure |
| `review-pull-request` | `github/pull_request.review_requested` | Runs the shared review pipeline |

**Inline fallback.** Every event has a way to run without Inngest:

```text
tRPC mutation → ctx.emit = dispatchEvent  (features/inngest/dispatch.ts)
   → inngest.send(event)
        └─ throws → after(() => runGeneratePrd / runGenerateTasks(data, inlineStep))
                       └─ fails → markPrdGenerationFailed / markTaskGenerationFailed
GitHub webhook → inngest.send(...)  └─ throws → runReviewForPullRequest() inline
```

`inlineStep` (`features/inngest/step.ts`) runs each `step.run` once, in order, with a
JSON round-trip so the job sees the same shapes as under Inngest.

---

## 5. AI code review (scoring)

The PR reviewer (`features/ai/qa-reviewer.ts`) evaluates **each PRD acceptance
criterion** as `met` / `partial` / `not_met` with cited evidence. The compliance
score is **derived from that breakdown** (met = 100%, partial = 50%, not_met = 0%),
not a flat constant — so it tracks the actual PR. Every non-positive finding carries a
concrete `suggestion`, and the reviewer reads the **full per-file diff + commit
messages**. The deterministic mirror in `@repo/services/shipflow/code-review.ts`
computes the same met-ratio score and is unit-tested.

---

## 6. Coding agent & repo context

The Agent (`/agent`) turns a prompt, or a feature's tasks, into a plan plus full file
contents and commits them to the feature's PR.

```text
Connect repo ──► buildRepoContext()  (features/repo-context/repo-context.ts)
   walk git tree → pick high-priority files → 1 AI summarize call
   → upsert repo_context { overview, stack, tree[], summaries{}, lastSha }

Prompt ──► POST /api/agent/stream  (features/agent/server/run.ts + engine.ts)
   load the user's key (agent_provider_key), repo_context, PRD + selected tasks
   → streamText with the chosen provider → plan JSON streamed to the client
   → "Raise PR" commits files via the git data API on feature/<slug>
       (new PR, or another commit on the feature's existing PR)

Reviews page ──► "Fix with Agent" → /agent?prompt=<open findings>&repo=…&feature=…

PR merged ──► refreshRepoContextIfStale()  (rebuilds only if head sha changed)
```

Storage is a **structured summary snapshot** (one `repo_context` row per repo), not a
vector store.

With Redis configured (a self-hosted `REDIS_URL`, or Upstash via `UPSTASH_REDIS_REST_*`),
agent runs are **resumable**:
`produce.ts` streams a segment for a bounded time budget while appending the text to
`run-store.ts`; a time-budget hit or client disconnect marks the run `paused`, and the
client continues it via `/api/agent/stream/continue` (or reconnects after a reload via
`/api/agent/stream/status`). Without Redis, one request streams the whole run.

---

## 7. Data & multi-tenancy

- Every domain table carries an `organization_id`; queries are scoped through
  `orgProcedure` / explicit org checks.
- One workspace is created per user on first sign-in; creating more organizations is
  not offered in the UI. Invites and roles still work for a small team.
- There is no push channel: lists poll while background jobs run
  (`lib/background-refresh.ts`).
- Migrations are generated from the Drizzle schema (`pnpm db:generate`) and applied
  with `pnpm db:migrate`.

---

## 8. Where to look

| You want to… | Start here |
|--------------|-----------|
| Add a typed API procedure | `packages/trpc/server/routes/**` |
| Change domain rules (testable) | `packages/services/shipflow/**` |
| Touch an AI agent | `apps/web/features/ai/**`, `apps/web/features/agent/**`, `apps/web/features/repo-context/**` |
| Add a background job | `apps/web/features/inngest/functions/**` |
| Edit the schema | `packages/database/models/shipflow.ts` → `pnpm db:generate` |
| Adjust auth/route protection | `apps/web/middleware.ts`, `apps/web/features/auth/**` |

See [CONTRIBUTING.md](./CONTRIBUTING.md) for workflow and [SECURITY.md](./SECURITY.md)
for the security model.
