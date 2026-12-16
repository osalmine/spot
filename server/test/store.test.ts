import { describe, expect, it } from "vitest";
import { type KVLike, SpotStore } from "../src/store/store";

class MemoryKV implements KVLike {
	data = new Map<string, string>();
	async get(key: string) {
		return this.data.get(key) ?? null;
	}
	async put(key: string, value: string) {
		this.data.set(key, value);
	}
	async list({ prefix }: { prefix: string }) {
		const keys = [...this.data.keys()].filter((k) => k.startsWith(prefix)).sort();
		return { keys: keys.map((name) => ({ name })), list_complete: true };
	}
}

const fixedNow = () => new Date("2026-12-16T12:00:00Z");

describe("SpotStore profile", () => {
	it("returns defaults when nothing is stored", async () => {
		const store = new SpotStore(new MemoryKV(), "1", fixedNow);
		expect(await store.getProfile()).toEqual({
			goals: [],
			targets: [],
			constraints: [],
			preferences: { units: "kg" },
		});
	});

	it("replaces top-level fields and merges preferences", async () => {
		const store = new SpotStore(new MemoryKV(), "1", fixedNow);
		await store.updateProfile({ goals: ["get stronger"], preferences: { units: "kg", sessionsPerWeek: 4 } });
		const next = await store.updateProfile({ goals: ["bench 100kg"], preferences: { units: "kg", sessionMinutes: 60 } });
		expect(next.goals).toEqual(["bench 100kg"]);
		expect(next.preferences).toEqual({ units: "kg", sessionsPerWeek: 4, sessionMinutes: 60 });
		expect(next.updatedAt).toBe("2026-12-16T12:00:00.000Z");
	});

	it("keeps users apart", async () => {
		const kv = new MemoryKV();
		await new SpotStore(kv, "1", fixedNow).updateProfile({ goals: ["mine"] });
		expect((await new SpotStore(kv, "2", fixedNow).getProfile()).goals).toEqual([]);
	});
});

describe("SpotStore coaching log", () => {
	const entry = (date: string) => ({ date, call: "normal" as const, plan: "Push day", rationale: "Slept fine" });

	it("returns recent entries newest first and drops old ones", async () => {
		const store = new SpotStore(new MemoryKV(), "1", fixedNow);
		for (const d of ["2026-12-01", "2026-12-10", "2026-12-16", "2026-12-14"]) await store.logPlan(entry(d));
		const recent = await store.recentLog(7);
		expect(recent.map((e) => e.date)).toEqual(["2026-12-16", "2026-12-14", "2026-12-10"]);
	});

	it("replaces an entry logged twice for the same date", async () => {
		const store = new SpotStore(new MemoryKV(), "1", fixedNow);
		await store.logPlan(entry("2026-12-16"));
		await store.logPlan({ ...entry("2026-12-16"), call: "rest" });
		const recent = await store.recentLog(1);
		expect(recent).toHaveLength(1);
		expect(recent[0]?.call).toBe("rest");
	});

	it("rejects bad dates", async () => {
		const store = new SpotStore(new MemoryKV(), "1", fixedNow);
		await expect(store.logPlan(entry("16.12.2026"))).rejects.toThrow();
	});
});
