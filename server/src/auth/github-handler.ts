// Adapted from cloudflare/ai demos/remote-mcp-github-oauth (MIT, Copyright (c) 2025 Cloudflare, Inc.)

import type { AuthRequest, OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import { env } from "cloudflare:workers";
import { Hono } from "hono";

import { isAllowed, parseAllowlist } from "./allowlist";
import type { Props } from "./props";
import { ApprovalStateSchema, GitHubUserSchema } from "./schemas";
import { fetchUpstreamAuthToken, getUpstreamAuthorizeUrl } from "./upstream";
import {
  addApprovedClient,
  bindStateToSession,
  createOAuthState,
  generateCSRFProtection,
  isClientApproved,
  OAuthError,
  renderApprovalDialog,
  validateCSRFToken,
  validateOAuthState,
} from "./workers-oauth-utils";

const app = new Hono<{ Bindings: Env & { OAUTH_PROVIDER: OAuthHelpers } }>();

app.get("/", (c) => c.text("Spot MCP server. Connect an MCP client to /mcp."));

app.get("/authorize", async (c) => {
  const oauthReqInfo = await c.env.OAUTH_PROVIDER.parseAuthRequest(c.req.raw);
  const { clientId } = oauthReqInfo;
  if (clientId === "") {
    return c.text("Invalid request", 400);
  }

  const alreadyApproved = await isClientApproved(c.req.raw, clientId, env.COOKIE_ENCRYPTION_KEY);
  if (alreadyApproved) {
    const { stateToken } = await createOAuthState(oauthReqInfo, c.env.OAUTH_KV);
    const { setCookie: sessionBindingCookie } = await bindStateToSession(stateToken);
    return redirectToGithub(
      c.req.raw,
      stateToken,
      new Headers({ "Set-Cookie": sessionBindingCookie }),
    );
  }

  const { token: csrfToken, setCookie } = generateCSRFProtection();

  return renderApprovalDialog(c.req.raw, {
    client: await c.env.OAUTH_PROVIDER.lookupClient(clientId),
    csrfToken,
    server: {
      description: "Spot, a personal trainer MCP server. Sign in with GitHub to continue.",
      name: "Spot",
    },
    setCookie,
    state: { oauthReqInfo },
  });
});

app.post("/authorize", async (c) => {
  try {
    const formData = await c.req.raw.formData();
    validateCSRFToken(formData, c.req.raw);

    const encodedState = formData.get("state");
    if (typeof encodedState !== "string" || encodedState === "") {
      return c.text("Missing state in form data", 400);
    }

    let decodedState: unknown;
    try {
      decodedState = JSON.parse(atob(encodedState));
    } catch {
      return c.text("Invalid state data", 400);
    }

    const parsedState = ApprovalStateSchema.safeParse(decodedState);
    if (!parsedState.success) {
      return c.text("Invalid request", 400);
    }
    const { oauthReqInfo } = parsedState.data;

    const approvedClientCookie = await addApprovedClient(
      c.req.raw,
      oauthReqInfo.clientId,
      c.env.COOKIE_ENCRYPTION_KEY,
    );

    const { stateToken } = await createOAuthState(oauthReqInfo, c.env.OAUTH_KV);
    const { setCookie: sessionBindingCookie } = await bindStateToSession(stateToken);

    const headers = new Headers();
    headers.append("Set-Cookie", approvedClientCookie);
    headers.append("Set-Cookie", sessionBindingCookie);

    return redirectToGithub(c.req.raw, stateToken, headers);
  } catch (error) {
    if (error instanceof OAuthError) {
      return error.toResponse();
    }
    console.error("POST /authorize error:", error);
    return c.text("Internal server error", 500);
  }
});

function redirectToGithub(request: Request, stateToken: string, headers: Headers): Response {
  headers.set(
    "Location",
    getUpstreamAuthorizeUrl({
      client_id: env.GITHUB_CLIENT_ID,
      redirect_uri: new URL("/callback", request.url).href,
      scope: "read:user",
      state: stateToken,
      upstream_url: "https://github.com/login/oauth/authorize",
    }),
  );
  return new Response(null, { headers, status: 302 });
}

app.get("/callback", async (c) => {
  let oauthReqInfo: AuthRequest;
  let clearSessionCookie: string;

  try {
    const result = await validateOAuthState(c.req.raw, c.env.OAUTH_KV);
    oauthReqInfo = result.oauthReqInfo;
    clearSessionCookie = result.clearCookie;
  } catch (error) {
    if (error instanceof OAuthError) {
      return error.toResponse();
    }
    return c.text("Internal server error", 500);
  }

  if (oauthReqInfo.clientId === "") {
    return c.text("Invalid OAuth request data", 400);
  }

  const [accessToken, errResponse] = await fetchUpstreamAuthToken({
    client_id: c.env.GITHUB_CLIENT_ID,
    client_secret: c.env.GITHUB_CLIENT_SECRET,
    code: c.req.query("code"),
    redirect_uri: new URL("/callback", c.req.url).href,
    upstream_url: "https://github.com/login/oauth/access_token",
  });
  if (errResponse !== null) {
    return errResponse;
  }

  const userResp = await fetch("https://api.github.com/user", {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${accessToken}`,
      "User-Agent": "spot-mcp",
    },
  });
  if (!userResp.ok) {
    return c.text("Failed to fetch GitHub user", 502);
  }
  const parsedUser = GitHubUserSchema.safeParse(await userResp.json());
  if (!parsedUser.success) {
    return c.text("Unexpected GitHub user response", 502);
  }
  const user = parsedUser.data;

  if (!isAllowed(user.id, parseAllowlist(c.env.ALLOWED_GITHUB_IDS))) {
    console.warn(`Rejected sign-in from GitHub user id ${user.id}`);
    return c.text("This Spot instance is private.", 403);
  }

  const props: Props = { githubId: user.id, login: user.login };
  const { redirectTo } = await c.env.OAUTH_PROVIDER.completeAuthorization({
    metadata: { label: user.login },
    props,
    request: oauthReqInfo,
    scope: oauthReqInfo.scope,
    userId: String(user.id),
  });

  const headers = new Headers({ Location: redirectTo });
  if (clearSessionCookie !== "") {
    headers.set("Set-Cookie", clearSessionCookie);
  }
  return new Response(null, { status: 302, headers });
});

export { app as GitHubHandler };
