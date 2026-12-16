export function parseAllowlist(raw: string | undefined): ReadonlySet<number> {
  if (raw === undefined || raw.trim() === "") {
    return new Set();
  }
  const ids = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "")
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
  return allowlist.size > 0 && allowlist.has(githubUserId);
}
