# spot

Spot is a personal trainer agent. Claude plans your workouts from your training history ([Jefit](https://www.jefit.com/)), and your recovery ([Oura](https://ouraring.com/)).

It has two parts:

- **[`skills/spot-coach`](skills/spot-coach/SKILL.md):** the coaching logic as a Claude skill. Works with just the Jefit MCP connected; reads Oura through Spot once that's built.
- **[`server/`](server/):** the Spot MCP server on Cloudflare Workers, behind a GitHub sign-in that only you can pass. It's a skeleton for now (one `whoami` tool); what it stores is still being designed.

Spot will pull Oura data itself (webhooks into D1) and serve it to Claude. Heads up: Oura's API terms only allow AI access through Oura's own MCP server, so this is meant for your own single-user deployment, at your own risk. See [docs/architecture.md](docs/architecture.md).

## Setup

### 1. Connect Jefit to Claude

Add Jefit as a connector in Claude (it has an official MCP server). Until Spot's Oura ingestion lands, the skill asks how you feel instead of reading Oura.

### 2. Install the skill

Upload `skills/spot-coach` as a skill in Claude (Settings → Capabilities → Skills), or copy it into `~/.claude/skills/` for Claude Code.

### 3. Deploy the Spot MCP server (optional, skeleton for now)

```bash
pnpm install   # Node 26 + pnpm 12, from the repo root
cd server

# KV namespace for OAuth grants: paste the id into wrangler.jsonc
pnpm exec wrangler kv namespace create OAUTH_KV
```

Create a [GitHub OAuth App](https://github.com/settings/applications/new):

- Homepage URL: `https://spot-mcp.<your-subdomain>.workers.dev`
- Callback URL: `https://spot-mcp.<your-subdomain>.workers.dev/callback`

Then in `wrangler.jsonc` set:

- `MCP_RESOURCE` to `https://spot-mcp.<your-subdomain>.workers.dev/mcp`
- `ALLOWED_GITHUB_IDS` to your numeric GitHub id (`gh api user --jq .id`)

```bash
pnpm exec wrangler secret put GITHUB_CLIENT_ID
pnpm exec wrangler secret put GITHUB_CLIENT_SECRET
pnpm exec wrangler secret put COOKIE_ENCRYPTION_KEY   # openssl rand -hex 32
pnpm run deploy
```

Add `https://spot-mcp.<your-subdomain>.workers.dev/mcp` as a custom connector in Claude and sign in with GitHub.

### Local dev

```bash
cd server
cp .dev.vars.example .dev.vars   # fill in a GitHub OAuth app with callback http://localhost:8788/callback
pnpm dev
npx @modelcontextprotocol/inspector   # connect to http://localhost:8788/mcp
```

```bash
pnpm typecheck && pnpm test
```
