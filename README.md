# spot

Spot is a personal trainer agent. Claude plans your workouts from your training history ([Jefit](https://www.jefit.com/)), your recovery ([Oura](https://ouraring.com/)) and your long-term goals.

It has two parts:

- **[`skills/spot-coach`](skills/spot-coach/SKILL.md):** the coaching logic as a Claude skill. Works on its own with the Jefit and Oura MCP servers connected.
- **[`server/`](server/):** the Spot MCP server on Cloudflare Workers. Stores your goals, constraints and a daily coaching log behind a GitHub sign-in that only you can pass.

Spot never touches Oura's API: Oura's terms only allow AI access through Oura's own MCP server. See [docs/architecture.md](docs/architecture.md).

## Setup

### 1. Connect Jefit and Oura to Claude

Add both as connectors in Claude. Jefit has an official MCP server; for Oura, use Oura's official MCP server.

### 2. Install the skill

Upload `skills/spot-coach` as a skill in Claude (Settings → Capabilities → Skills), or copy it into `~/.claude/skills/` for Claude Code.

### 3. Deploy the Spot MCP server (optional, adds memory)

```bash
pnpm install   # Node 26 + pnpm 12, from the repo root
cd server

# KV namespaces: paste the ids into wrangler.jsonc
pnpm exec wrangler kv namespace create OAUTH_KV
pnpm exec wrangler kv namespace create SPOT_KV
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
