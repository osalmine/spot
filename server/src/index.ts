import { env } from "cloudflare:workers";
import OAuthProvider from "@cloudflare/workers-oauth-provider";
import { createMcpHandler, getMcpAuthContext } from "agents/mcp/server";
import { GitHubHandler } from "./auth/github-handler";
import type { Props } from "./auth/props";
import { createSpotServer } from "./mcp/server";
import { SpotStore } from "./store/store";

const mcpHandler = createMcpHandler(() => {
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
	defaultHandler: GitHubHandler as any,
	tokenEndpoint: "/token",
	resourceMetadata: { resource: env.MCP_RESOURCE },
	refreshTokenIdleTTL: 60 * 60 * 24 * 30,
});
