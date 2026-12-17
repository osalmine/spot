import { readFileSync } from "node:fs";

const input = JSON.parse(readFileSync(0, "utf8"));
const command = typeof input?.tool_input?.command === "string" ? input.tool_input.command : "";

const withoutQuoted = command
  .replace(/'[^']*'/g, "''")
  .replace(/"(?:[^"\\]|\\.)*"/g, '""')
  .replace(/<<-?\s*['"]?(\w+)['"]?[\s\S]*?\n\1\b/g, "");

const segments = withoutQuoted.split(/&&|\|\||;|\||\n/);

const reasons = [];

for (const segment of segments) {
  const tokens = segment.trim().split(/\s+/).filter(Boolean);
  const gitIndex = tokens.findIndex((t) => t === "git" || t.endsWith("/git"));
  const envBypass = tokens.some((t) => /^LEFTHOOK(_EXCLUDE|_SKIP)?=/.test(t) || /^SKIP=/.test(t));
  if (envBypass) {
    reasons.push("disabling lefthook through environment variables");
  }
  if (tokens.includes("lefthook") && tokens.includes("uninstall")) {
    reasons.push("uninstalling the git hooks");
  }
  if (gitIndex === -1) {
    continue;
  }
  const args = tokens.slice(gitIndex + 1);
  if (args.some((t) => t.startsWith("core.hooksPath") || t.includes("core.hookspath"))) {
    reasons.push("overriding core.hooksPath");
  }
  const subcommand = args.find((t) => !t.startsWith("-") && !t.includes("="));
  if (args.includes("--no-verify")) {
    reasons.push(`git ${subcommand ?? ""} --no-verify`.replace(/\s+/g, " "));
  }
  if (subcommand === "commit" && args.some((t) => /^-[a-zA-Z]*n[a-zA-Z]*$/.test(t))) {
    reasons.push("git commit -n (short for --no-verify)");
  }
}

if (reasons.length > 0) {
  process.stderr.write(
    `Blocked: ${[...new Set(reasons)].join(", ")}. The pre-commit and pre-push hooks must run. ` +
      "Fix whatever the hook reports (pnpm check) and commit normally.\n",
  );
  process.exit(2);
}
