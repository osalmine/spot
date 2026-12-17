import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { createMcpHandler, getMcpAuthContext } from "agents/mcp/server";
import { env } from "cloudflare:workers";

import { GitHubHandler } from "./auth/github-handler";
import { PropsSchema } from "./auth/props";
import { createSpotServer } from "./mcp/server";

const mcpHandler = createMcpHandler(() => {
  const props = PropsSchema.parse(getMcpAuthContext()?.props);
  return createSpotServer(props);
});

const apiHandler = {
  async fetch(request: Request, bindings: Env, ctx: ExecutionContext): Promise<Response> {
    return mcpHandler(request, bindings, ctx);
  },
} satisfies ExportedHandler<Env>;

const THIRTY_DAYS_IN_SECONDS = 60 * 60 * 24 * 30;

const provider = new OAuthProvider<Env>({
  apiHandler,
  apiRoute: "/mcp",
  authorizeEndpoint: "/authorize",
  clientRegistrationEndpoint: "/register",
  defaultHandler: GitHubHandler,
  tokenEndpoint: "/token",
  resourceMetadata: { resource: env.MCP_RESOURCE },
  refreshTokenIdleTTL: THIRTY_DAYS_IN_SECONDS,
});

export default provider;
