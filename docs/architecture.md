# Spot architecture

## Shape

```
              ┌────────────────── Claude ──────────────────┐
              │   spot-coach skill (coaching logic)        │
              └──────┬───────────────────────────┬─────────┘
                     │ MCP                       │ MCP
          ┌──────────▼───────────────┐    ┌──────▼──────┐
          │ Spot MCP (CF Worker)     │    │ Jefit MCP   │
          │  tools read from D1 only │    │ (Jefit's)   │
          │                          │    └─────────────┘
          │  /oura/webhook ◄─────────┼──── Oura webhooks (thin: "object X changed")
          │  cron (daily) ───────────┼───► Oura API v2 (fetch changed docs,
          │  queue/waitUntil ────────┼───►  backfill, renew subscriptions)
          │                          │
          │  D1: oura_documents,     │
          │      oura_tokens (enc.), │
          │      webhook_events      │
          │  KV: OAUTH_KV (MCP auth) │
          └──────────────────────────┘
```

Jefit stays as it is: Claude reads it directly through Jefit's MCP. Oura goes through Spot: Spot owns the Oura connection, keeps its own copy of the data in D1, and Claude reads that copy through Spot's MCP tools.

Today (PR #1) only the skeleton exists: GitHub-allowlisted OAuth and a `whoami` tool. Everything Oura below is the plan for the next phase.

## Oura: API, on our terms

Decision (2026-12-17): Spot calls the Oura API directly. This is a deliberate trade-off.

- **Terms risk.** The [Oura API & MCP Agreement](https://cloud.ouraring.com/legal/api-agreement) (in effect since 8 June 2026, §4(d)) says LLMs may only access Oura data through Oura's own MCP server. Feeding API data to Claude breaks that. Accepted for a single-user personal deployment; anyone self-hosting Spot makes that call for themselves, and a hosted multi-user Spot would have to go back to Oura's MCP.
- **Apple Health is not an option.** HealthKit has no server-side or web API; data only leaves the phone through an iOS app or manual export. Not worth building an iOS app to get a lossy copy of what Oura already exposes.

### Ingestion: webhooks first, API only to fill in

Oura webhooks are thin: each delivery says `{ event_type, data_type, object_id, event_time, user_id }` and nothing else. So every change still costs one API read, but only for data that actually changed, never polling.

1. **Subscribe** once per `data_type` × `event_type` (`create`, `update`, `delete`) with `POST /v2/webhook/subscription` (app credentials in `x-client-id` / `x-client-secret`). Starting set: `daily_readiness`, `daily_sleep`, `sleep`, `daily_activity`, `workout`, `daily_stress`. Heart rate (5-minute samples) is left out on purpose: high volume, low coaching value.
2. **Verify.** Oura confirms the callback with a `GET ?verification_token=…&challenge=…`; we check the token (a `wrangler secret`) and echo `{ "challenge": … }`.
3. **Receive** `POST /oura/webhook`:
   - Check `x-oura-signature` (HMAC-SHA256 of `x-oura-timestamp` + body, keyed with the client secret, constant-time compare) and reject stale timestamps. Exact byte format to be confirmed against a real delivery.
   - Insert `(data_type, object_id, event_time)` into `webhook_events`; a duplicate is a no-op, because Oura retries up to 10 times.
   - Return 200 straight away (Oura wants a 2xx within 10 s) and do the fetch in `ctx.waitUntil`.
4. **Fetch** `GET /v2/usercollection/{data_type}/{object_id}` and upsert into `oura_documents`. `delete` events delete the row.
5. **Daily cron** (Workers Cron Trigger):
   - Renew any subscription whose `expiration_time` is within 3 days (`PUT /v2/webhook/subscription/renew/{id}`). Missing this silently stops delivery.
   - Reconcile the last 3 days with the list endpoints (`?start_date=&end_date=`, one call per data type) to catch anything a lost webhook or a failed `waitUntil` missed.
   - Retry `webhook_events` rows still marked unfetched.
6. **Backfill** once after connecting: list endpoints for the last 90 days, one paginated call per data type.

### Rate limits

Oura limits per access token and per app, answers `429` with `Retry-After` / `X-RateLimit-*` headers, and says correctly built webhook apps basically never hit them. Our budget is tiny anyway: roughly 10 to 20 webhook-driven reads a day plus 6 reconcile calls and a couple of renewals. Rules that keep it that way:

- MCP tool calls never hit the Oura API. They read D1. Claude asking 50 questions costs zero Oura requests.
- On `429`, stop, store `Retry-After`, and let the next cron run pick it up. No retry loops.
- Every outgoing Oura request goes through one client that sets `User-Agent` and logs status + rate-limit headers, never bodies.

### Oura OAuth and token storage

Personal access tokens are gone (Dec 2025), so Spot registers an Oura OAuth app (client id + secret as `wrangler secret`).

- **Connect flow:** a `connect_oura` MCP tool returns a one-time link to `/oura/connect`, with state signed and bound to the signed-in GitHub id. `/oura/callback` exchanges the code. Scopes: `daily`, `workout`, `session` (add `spo2` / `heartrate` only if a tool needs them; no `email` / `personal`).
- **Storage: D1, not KV.** Oura refresh tokens are single-use and rotate on every refresh. KV is eventually consistent (a read can be up to ~60 s stale), so a stale read would replay a spent refresh token and lock Spot out until a manual reconnect. D1 reads its own writes.
- **Rotation is compare-and-swap:** `UPDATE oura_tokens SET … , version = version + 1 WHERE version = ?`. If two invocations race, one loses the update and re-reads instead of burning the token twice.
- **Encrypted at the app layer** with AES-GCM using a key from `wrangler secret` (`OURA_TOKEN_KEY`), on top of Cloudflare's at-rest encryption. A D1 export alone doesn't leak working tokens.
- **Disconnect tool:** revokes at `api.ouraring.com/oauth/revoke`, deletes tokens, deletes subscriptions, and optionally wipes `oura_documents`.

### D1 schema (first cut)

| Table                | Holds                                                                                                                                                             |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `oura_documents`     | `data_type`, `object_id` (PK pair), `day`, `payload` (raw JSON from Oura), `fetched_at`. Queried with `json_extract`; no column-per-metric until a tool needs it. |
| `oura_tokens`        | encrypted access + refresh token, `expires_at`, `scopes`, `version`                                                                                               |
| `oura_subscriptions` | Oura subscription id, `data_type`, `event_type`, `expiration_time`                                                                                                |
| `webhook_events`     | dedupe key `(data_type, object_id, event_time)`, `status`, `attempts`, `last_error`                                                                               |

Migrations live in `server/migrations/` (`wrangler d1 migrations`). Free plan headroom: 5 GB storage, 5M row reads and 100k row writes a day; a year of daily Oura docs is a few thousand rows.

### Spot MCP tools for Oura (planned)

Read-only, all from D1: `get_recovery` (readiness + sleep for a date range, with the person's own 14-day baseline), `get_sleep_detail`, `get_activity`, `get_workouts`, plus `oura_status` (last sync, subscription health, last error). The skill switches from "Oura MCP" to these.

## Privacy

Oura data is the sensitive part, so:

- Only reachable through `/mcp`, which needs a Spot token, which needs a GitHub id on `ALLOWED_GITHUB_IDS`. The webhook route accepts only signed Oura deliveries and returns nothing.
- Never logged: no payloads or tokens in `console.*` or Workers observability, only ids, status codes and rate-limit headers.
- Never in KV: `OAUTH_KV` stays the OAuth library's alone.
- All secrets (`OURA_CLIENT_ID`, `OURA_CLIENT_SECRET`, `OURA_WEBHOOK_VERIFICATION_TOKEN`, `OURA_TOKEN_KEY`) in `wrangler secret` / `.dev.vars`.

## Auth (Spot's own)

- `workers-oauth-provider` makes the Worker an OAuth 2.1 authorization server for MCP clients (dynamic client registration + protected resource metadata, per the MCP auth spec). Tokens are bound to `MCP_RESOURCE`.
- Sign-in is delegated to GitHub. After GitHub returns, the callback checks the numeric GitHub user id against `ALLOWED_GITHUB_IDS` and returns 403 before any Spot token is issued. Empty allowlist = nobody gets in.
- The GitHub access token is thrown away after the id lookup; the grant only carries `{ githubId, login }`.

## Infra choice

Cloudflare Workers free plan: 100k requests/day, Cron Triggers, D1 and KV, no cold-start pausing, and a purpose-built OAuth library for MCP. The 10 ms CPU limit counts CPU only, not time spent waiting on Oura or D1, so fetch-and-upsert fits.

Considered:

- **Supabase Edge Functions + Postgres:** fine, but free projects pause after a week idle, which would also stop webhook delivery.
- **Vercel (`mcp-handler`) / Deno Deploy:** workable, less auth built in, no bundled SQL store.

## Roadmap

- **Phase 0:** skill + Jefit, no infra.
- **Phase 1 (PR #1):** Spot MCP skeleton: Workers + GitHub-allowlisted OAuth + a `whoami` tool.
- **Phase 2:** Oura ingestion: D1 + migrations, Oura OAuth connect/disconnect, webhook receiver, daily cron (renew, reconcile, retry), 90-day backfill, read-only Oura tools.
- **Phase 3:** coaching memory (goals, decisions, log) in D1, cron-triggered daily brief, then Claude Managed Agents / turbopuffer once there's enough history to search.
