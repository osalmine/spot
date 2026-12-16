import {
	type CoachingLogEntry,
	CoachingLogEntrySchema,
	type Profile,
	type ProfilePatch,
	ProfileSchema,
} from "./schemas";

/** The slice of KVNamespace Spot uses, so tests can pass an in-memory fake. */
export interface KVLike {
	get(key: string): Promise<string | null>;
	put(key: string, value: string): Promise<void>;
	list(opts: { prefix: string; cursor: string | null }): Promise<{
		keys: { name: string }[];
		list_complete: boolean;
		cursor?: string | undefined;
	}>;
}

const MAX_LOG_DAYS = 90;

export class SpotStore {
	private readonly kv: KVLike;
	private readonly userId: string;
	private readonly now: () => Date;

	constructor(kv: KVLike, userId: string, now: () => Date = () => new Date()) {
		this.kv = kv;
		this.userId = userId;
		this.now = now;
	}

	private profileKey() {
		return `spot:${this.userId}:profile`;
	}

	private logPrefix() {
		return `spot:${this.userId}:log:`;
	}

	async getProfile(): Promise<Profile> {
		const raw = await this.kv.get(this.profileKey());
		return ProfileSchema.parse(raw ? JSON.parse(raw) : {});
	}

	/** Shallow merge: each top-level field you send replaces the stored one. */
	async updateProfile(patch: ProfilePatch): Promise<Profile> {
		const current = await this.getProfile();
		const next = ProfileSchema.parse({
			...current,
			...patch,
			preferences: { ...current.preferences, ...patch.preferences },
			updatedAt: this.now().toISOString(),
		});
		await this.kv.put(this.profileKey(), JSON.stringify(next));
		return next;
	}

	/** One entry per date; logging the same date again replaces it. */
	async logPlan(entry: Omit<CoachingLogEntry, "createdAt">): Promise<CoachingLogEntry> {
		const full = CoachingLogEntrySchema.parse({ ...entry, createdAt: this.now().toISOString() });
		await this.kv.put(`${this.logPrefix()}${full.date}`, JSON.stringify(full));
		return full;
	}

	/** Entries from the last `days` days (inclusive of today), newest first. */
	async recentLog(days: number): Promise<CoachingLogEntry[]> {
		const window = Math.min(Math.max(1, Math.floor(days)), MAX_LOG_DAYS);
		const since = new Date(this.now());
		since.setUTCDate(since.getUTCDate() - (window - 1));
		const sinceDate = since.toISOString().slice(0, 10);

		const keys: string[] = [];
		let cursor: string | null = null;
		do {
			const page = await this.kv.list({ prefix: this.logPrefix(), cursor });
			for (const k of page.keys) {
				if (k.name.slice(this.logPrefix().length) >= sinceDate) keys.push(k.name);
			}
			cursor = page.list_complete ? null : (page.cursor ?? null);
		} while (cursor);

		const entries = await Promise.all(keys.map((k) => this.kv.get(k)));
		return entries
			.filter((v): v is string => v !== null)
			.map((v) => CoachingLogEntrySchema.parse(JSON.parse(v)))
			.sort((a, b) => b.date.localeCompare(a.date));
	}
}
