import type { AuthRequest } from "@cloudflare/workers-oauth-provider";
import { z } from "zod";

export const AuthRequestSchema = z.object({
  responseType: z.string(),
  clientId: z.string().min(1),
  redirectUri: z.string(),
  scope: z.array(z.string()),
  state: z.string(),
  codeChallenge: z.string().exactOptional(),
  codeChallengeMethod: z.string().exactOptional(),
  resource: z.string().exactOptional(),
  issuer: z.string().exactOptional(),
}) satisfies z.ZodType<AuthRequest>;

export const ApprovalStateSchema = z.object({ oauthReqInfo: AuthRequestSchema });

export const GitHubUserSchema = z.object({
  id: z.number().int().positive(),
  login: z.string().min(1),
});
