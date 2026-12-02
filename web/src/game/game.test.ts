import { describe, expect, it } from "vitest";
import type { MatchMode } from "../sim/contract";
import { MockSim } from "../sim/mock/mock";
import { DEFAULT_TABLE, Game, gameRules, latestSave, rememberedTable } from "./game";
import { earlierRules, localSaveStore, type SaveRecord, type SaveStore } from "./save";

function memoryStorage(init: Record<string, string> = {}) {
  const m = new Map<string, string>(Object.entries(init));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

function stores(): Record<MatchMode, SaveStore> {
  const s = memoryStorage();
  return {
    opening: localSaveStore(s, "o"),
    skirmish: localSaveStore(s, "s"),
    full: localSaveStore(s, "f"),
  };
}

/** A real mock save of a game under `mode`, a few ticks in. */
function saved(mode: MatchMode, savedAt: number): SaveRecord {
  const sim = new MockSim(7);
  sim.newGame(7, mode, mode === "opening" ? undefined : ["easy"]);
  sim.step(5);
  return { v: 1, sim: "mock", mode, seed: 7, tick: 5, tierName: "Foundation", worlds: 1, finished: false, savedAt, snapshot: sim.save() };
}

describe("one game", () => {
  it("starts every new game under the game's own rules, against the remembered table", () => {
    const game = new Game(new MockSim(1), stores());
    expect(game.mode.value).toBe("full");
    expect(game.rivals.value).toEqual(DEFAULT_TABLE);
    game.newGame(11);
    expect(game.frame.value?.match.mode).toBe("full");
    expect(game.frame.value?.match.players).toBe(2);
    game.setRivals(["aggressor", "easy"]);
    game.newGame(12);
    expect(game.frame.value?.match.players).toBe(3);
  });

  it("falls back to the longest rules an older build can play", () => {
    expect(gameRules(["opening", "skirmish", "full"])).toBe("full");
    expect(gameRules(["opening", "skirmish"])).toBe("skirmish");
    expect(gameRules(["opening"])).toBe("opening");
  });

  it("continues the most recent save, whatever its rules, and leaves the next new game the game", () => {
    const st = stores();
    st.full.write(saved("full", 100));
    st.skirmish.write(saved("skirmish", 300));
    st.opening.write(saved("opening", 200));
    const game = new Game(new MockSim(1), st);
    expect(game.save?.mode).toBe("skirmish");
    expect(earlierRules(game.save!)).toBe(true);
    expect(game.continueGame()).toBe(true);
    expect(game.frame.value?.match.mode).toBe("skirmish");
    expect(game.phase.value).toBe("playing");
    expect(game.mode.value).toBe("full");
    game.toMenu();
    game.newGame(5);
    expect(game.frame.value?.match.mode).toBe("full");
  });

  it("plays an old opening save to the end of its thread without a dead end", () => {
    const st = stores();
    st.opening.write(saved("opening", 50));
    const game = new Game(new MockSim(1), st);
    expect(game.continueGame()).toBe(true);
    const f = game.frame.value!;
    expect(f.match.mode).toBe("opening");
    expect(f.opening?.current).toBe("survey_a_world");
    // it still steps and takes orders as it always did
    game.stepNow(10);
    expect(game.frame.value!.tick).toBeGreaterThan(f.tick);
  });

  it("picks the newest of the slots", () => {
    const a = saved("opening", 1);
    const b = saved("full", 3);
    expect(latestSave({ opening: a, skirmish: null, full: b })).toBe(b);
    expect(latestSave({ opening: null, skirmish: null, full: null })).toBeNull();
  });
});

describe("the remembered table", () => {
  it("is one Standard rival on a first visit", () => {
    expect(rememberedTable(memoryStorage())).toEqual(["standard"]);
    expect(rememberedTable(null)).toEqual(["standard"]);
  });

  it("is the one table once set", () => {
    expect(rememberedTable(memoryStorage({ "starforge.table": '["easy","aggressor"]', "starforge.rivals.full": '["standard"]' }))).toEqual(["easy", "aggressor"]);
  });

  it("carries over the table remembered per mode before there was one game, the last mode used first", () => {
    const both = { "starforge.rivals.full": '["aggressor"]', "starforge.rivals.skirmish": '["easy","standard","aggressor"]' };
    expect(rememberedTable(memoryStorage(both))).toEqual(["aggressor"]);
    expect(rememberedTable(memoryStorage({ ...both, "starforge.mode": "skirmish" }))).toEqual(["easy", "standard", "aggressor"]);
    // the oldest builds kept one personality, under its own key
    expect(rememberedTable(memoryStorage({ "starforge.rival.skirmish": "aggressor" }))).toEqual(["aggressor"]);
    // junk is ignored
    expect(rememberedTable(memoryStorage({ "starforge.table": "nope", "starforge.rival.full": "nobody" }))).toEqual(["standard"]);
  });
});
