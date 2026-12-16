/**
 * Spot is single-tenant by design: only GitHub accounts whose numeric user id is
 * listed in ALLOWED_GITHUB_IDS can finish the OAuth flow. Numeric ids are used
 * (not logins) because logins can be renamed and then re-registered by someone else.
 */
export function parseAllowlist(raw: string | undefined): ReadonlySet<number> {
	if (!raw) return new Set();
	const ids = raw
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean)
		.map((s) => {
			const n = Number(s);
			if (!Number.isSafeInteger(n) || n <= 0) {
				throw new Error(`ALLOWED_GITHUB_IDS contains an invalid id: "${s}"`);
			}
			return n;
		});
	return new Set(ids);
}

export function isAllowed(githubUserId: number, allowlist: ReadonlySet<number>): boolean {
	// Fail closed: an empty allowlist lets nobody in.
	return allowlist.size > 0 && allowlist.has(githubUserId);
}
