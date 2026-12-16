/**
 * Context from the auth process. The OAuth provider encrypts it into the grant and
 * hands it to MCP handlers via getMcpAuthContext(). We deliberately do NOT keep the
 * upstream GitHub access token: Spot only needs to know who you are.
 */
export type Props = {
	githubId: number;
	login: string;
};
