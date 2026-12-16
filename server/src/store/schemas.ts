import { z } from "zod";

/**
 * What Spot knows that neither Jefit nor Oura does: your longer-term intent and
 * the coaching decisions made along the way. No Oura data is stored here.
 */

export const TargetSchema = z.object({
	lift: z.string().min(1).describe("Exercise name, e.g. 'Bench press'"),
	target: z.string().min(1).describe("Free-form target, e.g. '100 kg x 1' or '5 strict pull-ups'"),
	by: z.string().date().optional().describe("Target date, YYYY-MM-DD"),
});

export const ProfileSchema = z.object({
	goals: z.array(z.string().min(1)).default([]).describe("Big-picture goals in your own words"),
	targets: z.array(TargetSchema).default([]),
	constraints: z
		.array(z.string().min(1))
		.default([])
		.describe("Injuries, movement limits, equipment or schedule constraints"),
	preferences: z
		.object({
			units: z.enum(["kg", "lb"]).default("kg"),
			sessionsPerWeek: z.number().int().min(1).max(14).optional(),
			sessionMinutes: z.number().int().min(10).max(300).optional(),
			notes: z.string().optional(),
		})
		.default({ units: "kg" }),
	updatedAt: z.string().datetime().optional(),
});
export type Profile = z.infer<typeof ProfileSchema>;

export const ProfilePatchSchema = ProfileSchema.omit({ updatedAt: true }).partial();
export type ProfilePatch = z.infer<typeof ProfilePatchSchema>;

export const ReadinessCall = z.enum(["push", "normal", "easy", "rest"]);

export const CoachingLogEntrySchema = z.object({
	date: z.string().date().describe("Training date, YYYY-MM-DD"),
	call: ReadinessCall.describe("How hard today should be"),
	plan: z.string().min(1).max(4000).describe("What was planned, short"),
	rationale: z
		.string()
		.min(1)
		.max(4000)
		.describe("Why, in words. Describe recovery qualitatively; don't paste raw Oura metrics."),
	createdAt: z.string().datetime(),
});
export type CoachingLogEntry = z.infer<typeof CoachingLogEntrySchema>;
