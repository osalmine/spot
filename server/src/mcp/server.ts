import { McpServer } from "@modelcontextprotocol/server";

import type { Props } from "../auth/props";

export function createSpotServer(props: Props): McpServer {
  const server = new McpServer({ name: "spot", version: "0.1.0" });

  server.registerTool(
    "whoami",
    {
      description: "Returns the GitHub account this Spot connection is signed in as.",
      annotations: { readOnlyHint: true },
    },
    () => ({
      content: [
        {
          type: "text",
          text: `Signed in to Spot as ${props.login} (GitHub id ${props.githubId}).`,
        },
      ],
    }),
  );

  return server;
}
