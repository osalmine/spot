# Spot architecture

## Shape

```
                ┌──────────────── Claude ────────────────┐
                │  spot-coach skill (coaching logic)     │
                └───┬──────────────┬─────────────────┬───┘
                    │ MCP          │ MCP             │ MCP
             ┌──────▼─────┐ ┌──────▼──────┐  ┌───────▼────────┐
             │ Spot MCP   │ │ Jefit MCP   │  │ Oura MCP       │
             │ (this repo,│ │ (Jefit's)   │  │ (Oura's        │
             │ CF Worker) │ │             │  │  official)     │
             └────────────┘ └─────────────┘  └────────────────┘
```

Spot is **not** a data proxy. Claude talks to Jefit and Oura directly through their own MCP servers. Spot adds:

- **The coaching logic**, in `skills/spot-coach/SKILL.md`.
- **An authenticated MCP server** that will hold what neither app has (goals, constraints, coaching decisions). For now it only has a `whoami` tool to prove the sign-in works end to end; what it stores is still being designed. Until then, goals and decisions live in the Claude project's context.

## Why Oura goes through Oura's MCP

The [Oura API & MCP Agreement](https://cloud.ouraring.com/legal/api-agreement) (in effect since 8 June 2026) only allows large language models to access Oura data through Oura's own MCP server (§4(d)). Using the REST API to feed an AI model is a prohibited use. So Spot never calls the Oura API or stores raw Oura metrics.

## Auth

- `workers-oauth-provider` makes the Worker an OAuth 2.1 authorization server for MCP clients (dynamic client registration + protected resource metadata, per the MCP auth spec). Tokens are bound to `MCP_RESOURCE`.
- Sign-in is delegated to GitHub. After GitHub returns, the callback checks the numeric GitHub user id against `ALLOWED_GITHUB_IDS` and returns 403 before any Spot token is issued. Empty allowlist = nobody gets in.
- The GitHub access token is thrown away after the id lookup; the grant only carries `{ githubId, login }`.

## Infra choice

Cloudflare Workers free plan: 100k requests/day, KV for the OAuth grants, no cold-start pausing, and a purpose-built OAuth library for MCP.

Considered:

- **Supabase Edge Functions:** fine, but free projects pause after a week idle and Postgres isn't needed yet.
- **Vercel (`mcp-handler`) / Deno Deploy:** workable, less auth built in.

## Roadmap

- **Phase 0:** skill + Jefit + Oura, no infra. Validates whether the coaching is any good.
- **Phase 1 (this):** Spot MCP skeleton: Workers + GitHub-allowlisted OAuth + a `whoami` tool.
- **Phase 1b:** design what Spot stores (goals, decisions, coaching log) and add the tools.
- **Phase 2:** D1 for richer history, a cron-triggered daily brief, then Claude Managed Agents / turbopuffer once there's enough history to search.
