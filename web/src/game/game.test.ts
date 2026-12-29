import { describe, expect, it } from "vitest";
import type { MatchMode, Personality } from "../sim/contract";
import type { SimClient } from "../sim/client";
import { WasmSim } from "../sim/wasm";
import { engine, engineExports } from "../test/engine";
import { DEFAULT_TABLE, Game, gameRules, latestSave, probeSolo, rememberedTable } from "./game";
import { RULES, earlierRules, fromEarlierVersion, localSaveStore, type SaveRecord, type SaveStore } from "./save";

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

/** A real engine save of a game under `mode`, a few ticks in. */
function saved(mode: MatchMode, savedAt: number): SaveRecord {
  const sim = engine();
  sim.newGame(7, mode, mode === "opening" ? undefined : ["easy"]);
  sim.step(5);
  return { v: 1, sim: "wasm", rules: RULES, mode, seed: 7, tick: 5, tierName: "Foundation", worlds: 1, finished: false, savedAt, snapshot: sim.save() };
}

describe("one game", () => {
  it("protects the destination slot even when Continue shows a newer game", () => {
    const st = stores();
    const prior = saved("full", 100);
    st.full.write(prior);
    st.opening.write(saved("opening", 200));
    const game = new Game(engine(), st);
    game.requestNewGame("482913", "full");
    expect(game.save?.mode).toBe("opening");
    expect(game.pendingStart.value?.save).toEqual(prior);
    expect(st.full.read()).toEqual(prior);
    game.pendingStart.value = null;
    expect(game.continueGame("full")).toBe(true);
    expect(game.frame.value?.tick).toBe(5);
  });

  it("rechecks the save before replacing it and skips confirmation for finished games", () => {
    const st = stores();
    const game = new Game(engine(), st);
    game.requestNewGame(7, "full");
    const prior = st.full.read()!;
    st.full.write(saved("full", 200));
    game.requestNewGame(9, "full", prior);
    const pending = game.pendingStart.value!;
    expect(pending.save.tick).toBe(5);
    game.requestNewGame(pending.seed, pending.mode, pending.save);
    expect(st.full.read()?.seed).toBe(9);
    st.full.write({ ...prior, finished: true });
    game.requestNewGame(10, "full");
    expect(game.pendingStart.value).toBeNull();
    expect(st.full.read()?.seed).toBe(10);
  });

  it("switches compact panels and opens the selected world when following a repair", () => {
    const game = new Game(engine(), stores());
    game.newGame(12);
    game.toggleCompactPanel("system");
    expect(game.selected.value).toBeNull();
    game.toggleCompactPanel("model");
    expect(game.compactPanel.value).toBe("model");
    game.focus(1, { infra: "datacenter" });
    expect(game.compactPanel.value).toBeNull();
    expect(game.selected.value).toBe(1);
    game.toggleCompactPanel("model");
    game.select(null);
    expect(game.compactPanel.value).toBeNull();
  });

  it("keeps the table and exchange mutually exclusive", () => {
    const game = new Game(engine(), stores());
    game.newGame(12, "full", ["easy", "standard"]);
    game.openExchange();
    expect(game.exchange.value).not.toBeNull();
    game.openTable();
    expect(game.table.value).toBe(true);
    expect(game.exchange.value).toBeNull();
    game.openExchange();
    expect(game.table.value).toBe(false);
  });

  it("starts every new game under the game's own rules, against the remembered table", () => {
    const game = new Game(engine(), stores());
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
    const game = new Game(engine(), st);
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
    const game = new Game(engine(), st);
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

describe("a save from an earlier version of the game", () => {
  it("is known from its record and never tried: no error, no game, still listed to be cleared", () => {
    const st = stores();
    const { rules: _rules, ...old } = saved("full", 100);
    st.full.write(old);
    const game = new Game(engine(), st);
    expect(fromEarlierVersion(game.save!)).toBe(true);
    expect(game.continueGame()).toBe(false);
    expect(game.phase.value).toBe("start");
    expect(game.error.value).toBeNull();
    game.discardSave("full");
    expect(game.save).toBeNull();
  });

  it("is marked when the engine refuses it, and stays shown as such", () => {
    const st = stores();
    const rec = saved("full", 100);
    // a snapshot the engine refuses: one from a version it does not know
    const snap = JSON.parse(rec.snapshot) as { version: number };
    snap.version = 999;
    st.full.write({ ...rec, snapshot: JSON.stringify(snap) });
    const game = new Game(engine(), st);
    expect(fromEarlierVersion(game.save!)).toBe(false);
    expect(game.continueGame()).toBe(false);
    expect(game.error.value).toBeNull();
    expect(game.phase.value).toBe("start");
    expect(game.save?.refused).toBe(true);
    expect(fromEarlierVersion(game.save!)).toBe(true);
    // remembered across a reload
    expect(new Game(engine(), st).save?.refused).toBe(true);
  });

  it("marks every new save with the rules it was made under", () => {
    const st = stores();
    const game = new Game(engine(), st);
    game.newGame(4);
    game.autosave(true);
    expect(st.full.read()?.rules).toBe(RULES);
  });
});

/** The engine, recording every table it is asked to seat. */
class SeatingSim extends WasmSim {
  readonly seated: Array<readonly Personality[] | undefined> = [];
  constructor() {
    super(engineExports());
  }
  override newGame(seed: number, mode?: MatchMode, rivals?: readonly Personality[]): void {
    this.seated.push(rivals);
    super.newGame(seed, mode, rivals);
  }
}

/** The engine as one from before solo games behaved: an empty table seats its one rival. */
class OldEngineSim extends WasmSim {
  constructor() {
    super(engineExports());
  }
  override newGame(seed: number, mode?: MatchMode, rivals?: readonly Personality[]): void {
    super.newGame(seed, mode, rivals && rivals.length === 0 ? ["easy"] : rivals);
  }
}

describe("a table of none", () => {
  it("learns that the build plays alone, and lets the last rival go", () => {
    const game = new Game(engine(), stores());
    expect(game.solo.value).toBe(true);
    game.setRivals([]);
    expect(game.rivals.value).toEqual([]);
  });

  it("hands the sim an empty list, not an omitted one, and plays one seat", () => {
    const sim = new SeatingSim();
    const game = new Game(sim, stores());
    game.setRivals([]);
    sim.seated.length = 0;
    game.newGame(21);
    expect(sim.seated).toEqual([[]]);
    const f = game.frame.value!;
    expect([f.match.mode, f.match.players, f.players.length, f.rival]).toEqual(["full", 1, 1, null]);
    // the start screen's preview is the same table
    game.toMenu();
    sim.seated.length = 0;
    game.preview(21);
    expect(sim.seated).toEqual([[]]);
    // and a dev call with an explicit empty table means alone too
    game.setRivals(["easy"]);
    game.newGame(22, "full", []);
    expect(game.rivals.value).toEqual([]);
    expect(game.frame.value!.match.players).toBe(1);
  });

  it("remembers the empty table and restores it", () => {
    const keep = new Map<string, string>();
    const storage = { getItem: (k: string) => keep.get(k) ?? null };
    keep.set("starforge.table", "[]");
    expect(rememberedTable(storage)).toEqual([]);
    keep.set("starforge.table", '["aggressor"]');
    expect(rememberedTable(storage)).toEqual(["aggressor"]);
  });

  it("keeps at least one rival where the build cannot play alone", () => {
    expect(probeSolo(new OldEngineSim(), "full")).toBe(false);
    expect(probeSolo(engine(), "full")).toBe(true);
    expect(probeSolo(engine(), "opening")).toBe(false);
    const game = new Game(new OldEngineSim(), stores());
    expect(game.solo.value).toBe(false);
    game.setRivals([]);
    expect(game.rivals.value).toEqual(DEFAULT_TABLE);
    // a refusing engine is no solo engine either
    const refusing: SimClient = Object.assign(engine(), {
      newGame(this: WasmSim, seed: number, mode?: MatchMode, rivals?: readonly Personality[]) {
        if (rivals && rivals.length === 0) throw new Error("invalid_request");
        WasmSim.prototype.newGame.call(this, seed, mode, rivals);
      },
    });
    expect(probeSolo(refusing, "full")).toBe(false);
  });

  it("saves a solo game with no rival in its label, and continues it alone", () => {
    const st = stores();
    const game = new Game(engine(), st);
    game.setRivals([]);
    game.newGame(33);
    game.stepNow(30);
    game.autosave(true);
    const rec = game.save!;
    expect(rec.rivals).toBe(0);
    expect(rec.rival).toBeUndefined();
    expect(rec.rivalTierName).toBeUndefined();
    const again = new Game(engine(), st);
    expect(again.continueGame()).toBe(true);
    const f = again.frame.value!;
    expect([f.match.players, f.rival, f.tick >= 30]).toEqual([1, null, true]);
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
