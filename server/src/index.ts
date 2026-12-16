import { env } from "cloudflare:workers";
import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { createMcpHandler, getMcpAuthContext } from "agents/mcp/server";
import { GitHubHandler } from "./auth/github-handler";
import type { Props } from "./auth/props";
import { createSpotServer } from "./mcp/server";
import { SpotStore } from "./store/store";

const mcpHandler = createMcpHandler(() => {
	// OAuthProvider only reaches apiHandler with a valid token, so props are set.
	const props = getMcpAuthContext()?.props as Props | undefined;
	if (!props) throw new Error("Missing auth context");
	return createSpotServer(new SpotStore(env.SPOT_KV, String(props.githubId)));
});

const apiHandler = {
	fetch(request: Request, bindings: Env, ctx: ExecutionContext) {
		return mcpHandler(request, bindings, ctx);
	},
} satisfies ExportedHandler<Env>;

export default new OAuthProvider<Env>({
	apiHandler,
	apiRoute: "/mcp",
	authorizeEndpoint: "/authorize",
	clientRegistrationEndpoint: "/register",
	// biome-ignore lint/suspicious/noExplicitAny: Hono app satisfies the handler shape at runtime
	defaultHandler: GitHubHandler as any,
	tokenEndpoint: "/token",
	resourceMetadata: { resource: env.MCP_RESOURCE },
	// Refresh tokens expire after 30 idle days, so a forgotten connector stops working.
	refreshTokenIdleTTL: 60 * 60 * 24 * 30,
});
