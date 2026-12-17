# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What Spot is

A personal trainer agent: Claude plans workouts from Jefit (training history), Oura (recovery) and your goals. It's built for one user but meant to be open-sourceable later, so keep it generic.

Two parts:

- `skills/spot-coach/SKILL.md`: the coaching logic as a Claude skill. It's prose, not code, and decides how readiness maps to a `push` / `normal` / `easy` / `rest` call.
- `server/`: a remote MCP server on Cloudflare Workers (TypeScript). Currently a skeleton: GitHub-allowlisted OAuth and one `whoami` tool. Next it ingests Oura (webhooks + D1) and serves it to Claude; coaching memory (goals, decisions, log) comes after, and until then lives in the Claude project.

## Oura data rules

Spot calls the Oura API directly (Onni's call, 2026-12-17), even though Oura's API & MCP Agreement §4(d) only allows LLM access through Oura's own MCP. That's accepted for a single-user personal deployment; don't build anything that serves other people's Oura data. The ingestion design is in `docs/architecture.md` and not built yet. Rules for when it is:

- Webhooks are the feed. Oura API calls happen only in webhook processing, the daily cron and the one-off backfill, never inside an MCP tool handler. Tools read D1.
- On `429`, record `Retry-After` and stop; the cron retries. No retry loops.
- Oura tokens live in D1 (refresh tokens are single-use, KV's eventual consistency would replay a spent one), AES-GCM encrypted with `OURA_TOKEN_KEY`, rotated with a compare-and-swap on `version`.
- Never log Oura payloads or tokens, and never put Oura data in KV.
- Jefit is still read by Claude directly through Jefit's MCP; Spot doesn't proxy it.

## Commands

Node 26.15.0 (`.nvmrc`, enforced by `engines` + `engineStrict`) and pnpm 12 (pinned via `packageManager`, use corepack or install that version). The repo is a pnpm workspace with `server` as its only package; the lockfile is at the root.

```bash
pnpm install                       # from the repo root
pnpm check                         # fmt:check + lint + typecheck + test, what CI runs
pnpm fmt                           # oxfmt, writes in place
pnpm lint                          # oxlint, type-aware via tsrs

# from server/
pnpm test test/allowlist.test.ts   # one file
pnpm test -t "fails closed"        # one test by name
pnpm dev                           # wrangler dev on :8788, needs .dev.vars (see .dev.vars.example)
pnpm cf-typegen                    # regenerate worker-configuration.d.ts after editing wrangler.jsonc
pnpm exec wrangler deploy --dry-run --outdir /tmp/spotbuild   # check the bundle without deploying
```

`cf-typegen` passes `--strict-vars=false`; without it, empty vars like `ALLOWED_GITHUB_IDS: ""` get typed as the literal `""`.

CI (`.github/workflows/server.yml`) runs `pnpm install --frozen-lockfile`, then format check, lint, typecheck and tests.

Formatting is oxfmt with default settings plus `sortImports` (`.oxfmtrc.json` at the root), so import order is fixed by `pnpm fmt`, not by hand. Keep license header comments separated from the imports by a blank line, or the sorter moves them. Linting is oxlint (`server/.oxlintrc.json`): every category is on as an error, with type-aware rules and type checking through the `tsrs` backend (a Rust port of TS 7; oxlint picks it up automatically when installed). The `rules` block only turns off rules that contradict each other or fight normal Workers code. Never add `oxlint-disable` comments or switch rules off to get green; fix the code. Zod schemas validate anything untyped (JSON bodies, decoded state, auth props) instead of `as` casts, which `no-unsafe-type-assertion` rejects.

`pnpm-workspace.yaml` holds pnpm 12's supply-chain settings. `allowBuilds` approves install scripts only for `esbuild` and `workerd`, which wrangler needs. `permissions` denies agent-skill installs from `@cloudflare/workers-oauth-provider`. pnpm's minimum release age (24h) is enforced with no exceptions: never add `minimumReleaseAgeExclude`. If a version is too new, pin to an older one. Dependencies are pinned to exact versions (no `^` or `~`); `saveExact: true` makes `pnpm add` do that automatically. When a new dependency needs a build script, approve it with `pnpm approve-builds <pkg>` instead of turning the checks off.

`server/tsconfig.json` is deliberately as strict as TypeScript gets: `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `noPropertyAccessFromIndexSignature`, `erasableSyntaxOnly` (no enums, namespaces or constructor parameter properties), `verbatimModuleSyntax` (use `import type`), and no unused locals or params. Fix the code instead of loosening a flag or casting around it.

Don't write code comments in our own source. Put the why in names, types, tests, commit messages or this file. The only exceptions are license attribution headers, and the vendored `src/auth/workers-oauth-utils.ts` and `src/auth/upstream.ts`, which keep Cloudflare's original code style and comments and are excluded from oxfmt and oxlint (still typechecked).

Git hooks run through lefthook (`lefthook.yml`), installed by the root `prepare` script on `pnpm install`. Pre-commit formats staged files and re-stages them, then runs lint, typecheck and tests, plus lockfile and worker-types drift checks when the relevant files are staged. Pre-push runs `pnpm check`. A Claude Code `PreToolUse` hook (`.claude/hooks/block-hook-bypass.mjs`) blocks `--no-verify`, `git commit -n`, `LEFTHOOK=0`, `core.hooksPath` overrides and `lefthook uninstall`. When a hook fails, fix the cause.

## Server architecture

Request flow in `server/src/index.ts`: `OAuthProvider` from `@cloudflare/workers-oauth-provider` wraps everything.

- `/authorize`, `/callback` and `/` go to the Hono app in `src/auth/github-handler.ts` (`defaultHandler`).
- `/register` and `/token` are handled by the provider itself.
- `/mcp` reaches `apiHandler` only with a valid token. It's a stateless `createMcpHandler` from `agents/mcp/server` that builds a fresh `McpServer` per request from `src/mcp/server.ts`.

Auth model:

- GitHub is the upstream identity. In `/callback`, the numeric GitHub user id is checked against `ALLOWED_GITHUB_IDS` (`src/auth/allowlist.ts`) **before** `completeAuthorization`. An empty allowlist lets nobody in. Use numeric ids, not logins, because logins can be re-registered.
- The grant's props are only `{ githubId, login }` (`src/auth/props.ts`). The GitHub access token is thrown away on purpose.
- Tokens are bound to `MCP_RESOURCE` (`resourceMetadata`), which must match the deployed `/mcp` URL.
- `src/auth/workers-oauth-utils.ts` and `src/auth/upstream.ts` are adapted from Cloudflare's MIT `remote-mcp-github-oauth` demo, covering CSRF, state binding and the approval dialog. Keep their attribution headers.

Storage: only `OAUTH_KV`, owned by the OAuth library, which stores token hashes and encrypted props.

- Don't enable Zod's AOT compile (`zod/compile` / `z.compile`). It uses `new Function`, which Workers block ("Code generation from strings disallowed"), so it silently falls back to the normal parser.
- Real secrets (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `COOKIE_ENCRYPTION_KEY`) go in `wrangler secret` or `.dev.vars`, never in KV or `wrangler.jsonc`.

## Jefit specifics the skill relies on

Jefit weights are always pounds. On a Jefit Adaptive Plan, don't hand-write deloads or phases, and don't call `set_training_goal` without asking first because it restarts the plan from week 1. Keep `SKILL.md` consistent with these rules if you edit it.

## Plugins

`.claude/settings.json` enables `pstack@cursor-plugins` (Cursor's agent workflow plugin) for local sessions. Its skills use Cursor tool names; map them with `docs/harness/claude-code.md` inside the plugin. Anthropic-hosted cloud sessions ignore repo-declared marketplaces, so there the plugin comes from the user's claude.ai account instead.

## Roadmap context

The roadmap (in `docs/architecture.md`): Phase 0 is the skill alone. Phase 1 is this MCP skeleton. Phase 2 is Oura ingestion (D1, webhooks, daily cron, read-only Oura tools). Phase 3 is coaching memory, a cron daily brief, and later Claude Managed Agents and turbopuffer. Stay on free tiers.
