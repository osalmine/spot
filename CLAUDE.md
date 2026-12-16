# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What Spot is

A personal trainer agent: Claude plans workouts from Jefit (training history), Oura (recovery) and Spot's own store (goals, constraints, coaching log). It's built for one user but meant to be open-sourceable later, so keep it generic.

Two parts:
- `skills/spot-coach/SKILL.md`: the coaching logic as a Claude skill. It's prose, not code, and decides how readiness maps to a `push` / `normal` / `easy` / `rest` call.
- `server/`: a remote MCP server on Cloudflare Workers (TypeScript) that stores the profile and coaching log.

## Hard constraint: never call the Oura API

Oura's API & MCP Agreement (since June 2026, §4(d)) only lets LLMs access Oura data through **Oura's own MCP server**. Spot must not proxy, fetch or store Oura data. Claude reads Oura directly from Oura's MCP, and tool descriptions ask Claude to describe recovery in words rather than pass raw metrics to Spot. Jefit is also read by Claude directly through Jefit's MCP. Spot is a coach layer, not a data proxy. See `docs/architecture.md`.

## Commands

Node 26.15.0 (`.nvmrc`, enforced by `engines` + `engineStrict`) and pnpm 12 (pinned via `packageManager`, use corepack or install that version). The repo is a pnpm workspace with `server` as its only package; the lockfile is at the root.

```bash
pnpm install                       # from the repo root
pnpm typecheck && pnpm test        # from the root, runs in every package

# from server/
pnpm test test/store.test.ts       # one file
pnpm test -t "fails closed"        # one test by name
pnpm dev                           # wrangler dev on :8788, needs .dev.vars (see .dev.vars.example)
pnpm cf-typegen                    # regenerate worker-configuration.d.ts after editing wrangler.jsonc
pnpm exec wrangler deploy --dry-run --outdir /tmp/spotbuild   # check the bundle without deploying
```

`cf-typegen` passes `--strict-vars=false`; without it, empty vars like `ALLOWED_GITHUB_IDS: ""` get typed as the literal `""`.

CI (`.github/workflows/server.yml`) runs `pnpm install --frozen-lockfile`, typecheck and tests.

`pnpm-workspace.yaml` holds pnpm 12's supply-chain settings. `allowBuilds` approves install scripts only for `esbuild` and `workerd`, which wrangler needs. `permissions` denies agent-skill installs from `@cloudflare/workers-oauth-provider`. pnpm's minimum release age (24h) is enforced with no exceptions: never add `minimumReleaseAgeExclude`. If a version is too new, pin to an older one. Dependencies are pinned to exact versions (no `^` or `~`); `saveExact: true` makes `pnpm add` do that automatically. When a new dependency needs a build script, approve it with `pnpm approve-builds <pkg>` instead of turning the checks off.

`server/tsconfig.json` is deliberately as strict as TypeScript gets: `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess`, `noPropertyAccessFromIndexSignature`, `erasableSyntaxOnly` (no enums, namespaces or constructor parameter properties), `verbatimModuleSyntax` (use `import type`), and no unused locals or params. Fix the code instead of loosening a flag or casting around it.

Don't write code comments in our own source. Put the why in names, types, tests, commit messages or this file. The only exceptions are license attribution headers, and the vendored `src/auth/workers-oauth-utils.ts` and `src/auth/upstream.ts`, which keep Cloudflare's original comments.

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

Storage (`src/store/`):
- There are two KV namespaces. `OAUTH_KV` is owned by the OAuth library, which stores only token hashes and encrypted props. `SPOT_KV` holds Spot data, keyed `spot:{githubId}:profile` and `spot:{githubId}:log:{YYYY-MM-DD}`. Every key is scoped per user even though the deployment is single-user.
- `SpotStore` takes a `KVLike` interface and an injectable `now()` so tests run on plain vitest with an in-memory fake. There's no workers pool.
- Don't enable Zod's AOT compile (`zod/compile` / `z.compile`). It uses `new Function`, which Workers block ("Code generation from strings disallowed"), so it silently falls back to the normal parser.
- `schemas.ts` (zod 4) is the single source for both storage validation and MCP tool input schemas. `update_profile` replaces each top-level field but merges `preferences` key by key. `log_plan` keeps one entry per date, and a second call replaces it.
- Real secrets (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `COOKIE_ENCRYPTION_KEY`) go in `wrangler secret` or `.dev.vars`, never in KV or `wrangler.jsonc`.

## Jefit specifics the skill relies on

Jefit weights are always pounds. On a Jefit Adaptive Plan, don't hand-write deloads or phases, and don't call `set_training_goal` without asking first because it restarts the plan from week 1. Keep `SKILL.md` consistent with these rules if you edit it.

## Plugins

`.claude/settings.json` enables `pstack@cursor-plugins` (Cursor's agent workflow plugin) for local sessions. Its skills use Cursor tool names; map them with `docs/harness/claude-code.md` inside the plugin. Anthropic-hosted cloud sessions ignore repo-declared marketplaces, so there the plugin comes from the user's claude.ai account instead.

## Roadmap context

The roadmap (in `docs/architecture.md`) runs in three phases. Phase 0 is the skill alone. Phase 1 is this MCP server. Phase 2 adds D1 history, a cron daily brief, and later Claude Managed Agents and turbopuffer. Stay on free tiers.
