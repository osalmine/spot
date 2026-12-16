import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { ProfilePatchSchema, ReadinessCall } from "../store/schemas";
import type { SpotStore } from "../store/store";

const json = (value: unknown) => ({
	content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
});

/**
 * Spot's tools. Workout data comes from the Jefit MCP and recovery data from
 * Oura's official MCP, both connected to Claude directly. Spot only holds the
 * things neither app has: long-term intent and the coaching log.
 */
export function createSpotServer(store: SpotStore): McpServer {
	const server = new McpServer({ name: "spot", version: "0.1.0" });

	server.registerTool(
		"get_profile",
		{
			description:
				"Your long-term training profile: goals, lift targets, constraints (injuries, equipment, schedule) and preferences. Read this before planning a session.",
			annotations: { readOnlyHint: true },
		},
		async () => json(await store.getProfile()),
	);

	server.registerTool(
		"update_profile",
		{
			description:
				"Update the training profile. Each top-level field you send replaces the stored one (send the full goals list, not just the new goal). preferences is merged key by key.",
			inputSchema: ProfilePatchSchema,
		},
		async (patch) => json(await store.updateProfile(patch)),
	);

	server.registerTool(
		"log_plan",
		{
			description:
				"Record today's coaching call (push / normal / easy / rest), what was planned and why. One entry per date; logging a date again replaces it. Describe recovery in words, don't paste raw Oura metrics.",
			inputSchema: z.object({
				date: z.string().date().describe("Training date, YYYY-MM-DD in the athlete's time zone"),
				call: ReadinessCall,
				plan: z.string().min(1).max(4000),
				rationale: z.string().min(1).max(4000),
			}),
		},
		async (entry) => json(await store.logPlan(entry)),
	);

	server.registerTool(
		"get_coaching_log",
		{
			description:
				"Recent coaching calls, newest first. Use it to keep continuity (e.g. don't call 'push' three days running).",
			inputSchema: z.object({
				days: z.number().int().min(1).max(90).default(14),
			}),
			annotations: { readOnlyHint: true },
		},
		async ({ days }) => json(await store.recentLog(days)),
	);

	return server;
}
