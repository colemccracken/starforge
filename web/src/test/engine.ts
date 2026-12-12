/**
 * The real engine in tests: web/public/starforge.wasm, compiled once per test
 * file and instantiated fresh for every game. Tests that need frames, or a
 * Game to drive, get them from here: a new game and real commands, or a real
 * frame a test then edits. Nothing here is the game's rules; the engine is.
 *
 * Test-only: no page module imports this.
 */
import { existsSync, readFileSync } from "node:fs";
import type { Body, Command, Frame, InfraKind, MatchMode, Personality } from "../sim/contract";
import { normalizeFrame } from "../sim/normalize";
import { WasmSim, asStarforgeExports, type StarforgeExports } from "../sim/wasm";

const WASM = new URL("../../public/starforge.wasm", import.meta.url);

/** What a reader sees when the module is not there. */
export const ENGINE_MISSING = "The engine tests need web/public/starforge.wasm, which is missing: run `make wasm` at the repo root, then run the tests again.";

let compiled: WebAssembly.Module | null = null;

/** A fresh instance of the engine's exports. Throws one clear sentence when the module is missing. */
export function engineExports(): StarforgeExports {
  if (!compiled) {
    if (!existsSync(WASM)) throw new Error(ENGINE_MISSING);
    compiled = new WebAssembly.Module(new Uint8Array(readFileSync(WASM)));
  }
  return asStarforgeExports(new WebAssembly.Instance(compiled, {}).exports);
}

/** A WasmSim on a fresh engine, with no game yet. */
export function engine(): WasmSim {
  return new WasmSim(engineExports());
}

/** A seed the tests share, so a failure names the same game every run. */
export const SEED = 42;

export interface NewGame {
  seed?: number;
  /** One personality per opponent; `[]` is a game alone. Default: one easy rival (none in the opening). */
  rivals?: readonly Personality[];
}

/**
 * A real game and a little vocabulary to play it with. Every frame is the
 * engine's, made whole by normalizeFrame as the page makes it.
 */
export class Play {
  constructor(readonly sim: WasmSim) {}

  /** The player's frame now, with every event so far. */
  frame(): Frame {
    return normalizeFrame(this.sim.frame(0));
  }

  /** Advance and return the frame. */
  step(ticks = 1): Frame {
    this.sim.step(ticks);
    return this.frame();
  }

  /** Give an order the engine must accept; a refusal fails the test with the engine's reason. */
  order(command: Command): Frame {
    const r = this.sim.command(command);
    if (!r.ok) throw new Error(`the engine refused ${command.type}: ${r.code}: ${r.message}`);
    return this.frame();
  }

  /**
   * Step until `done` holds, at most `max` ticks; fails the test if it never
   * does. `every` looks only every so many ticks: quicker over a long wait,
   * for a state that lasts once it comes.
   */
  until(done: (f: Frame) => boolean, max = 2000, what = "the condition", every = 1): Frame {
    let f = this.frame();
    for (let i = 0; i < max && !done(f); i += every) f = this.step(every);
    if (!done(f)) throw new Error(`${what} did not come about within ${max} ticks (tick ${f.tick})`);
    return f;
  }

  /** Your homeworld. */
  home(f: Frame = this.frame()): Body {
    return f.bodies.find((b) => b.owner === "you" && b.is_home)!;
  }

  /** The closest world nobody holds, by orbit, that can be surveyed now. */
  nearestUnsurveyed(f: Frame = this.frame()): Body {
    const home = this.home(f);
    const r = home.orbit.parent === null ? home.orbit.radius : (f.bodies.find((b) => b.id === home.orbit.parent)?.orbit.radius ?? 0);
    const can = f.bodies.filter((b) => b.intel === "obscured" && !b.owner && b.survey?.enabled && b.orbit.parent === null && b.kind !== "asteroid_cluster");
    can.sort((a, b) => Math.abs(a.orbit.radius - r) - Math.abs(b.orbit.radius - r));
    return can[0]!;
  }

  /** Survey a world and wait for the probe: the world, surveyed. */
  survey(target: number = this.nearestUnsurveyed().id): Body {
    this.order({ type: "survey", target });
    const f = this.until((x) => x.bodies.find((b) => b.id === target)!.intel !== "obscured", 2000, "the survey");
    return f.bodies.find((b) => b.id === target)!;
  }

  /** Claim a surveyed world and wait for the colony to land: the world, owned. */
  claim(target: number): Body {
    this.order({ type: "claim", target });
    const f = this.until((x) => x.bodies.find((b) => b.id === target)!.owner === "you", 3000, "the claim");
    return f.bodies.find((b) => b.id === target)!;
  }

  /** Survey and claim the nearest world nobody holds: your first colony. */
  colony(): Body {
    const w = this.survey();
    return this.claim(w.id);
  }

  /** Raise one infrastructure family a level at a world and wait for it to finish. */
  upgrade(body: number, infra: InfraKind): Frame {
    this.order({ type: "upgrade", body, infra });
    return this.until((f) => !f.bodies.find((b) => b.id === body)!.infrastructure?.find((i) => i.kind === infra)?.project, 3000, `the ${infra} upgrade`);
  }

  /** Survey every world a probe can reach, in rounds, until no probe of yours is flying: the frame then. */
  surveyAll(): Frame {
    for (let round = 0; round < 6; round++) {
      const g = this.frame();
      const left = g.bodies.filter((b) => b.intel === "obscured" && b.survey?.enabled && !g.transits.some((t) => t.kind === "survey" && t.destination === b.id));
      if (!left.length && !g.transits.some((t) => t.kind === "survey" && t.owner === "you")) break;
      for (const b of left) this.sim.command({ type: "survey", target: b.id });
      this.until((x) => !x.transits.some((t) => t.kind === "survey" && t.owner === "you"), 2000, "the probes");
    }
    return this.frame();
  }

  /** Claim the next world nobody holds: a surveyed one if there is one, else survey on until there is. */
  claimNext(): Body {
    for (let tries = 0; tries < 8; tries++) {
      const open = this.frame().bodies.find((b) => b.intel === "surveyed" && !b.owner && b.claim?.enabled);
      if (open) return this.claim(open.id);
      this.survey();
    }
    throw new Error("no world could be claimed after eight surveys");
  }

  /**
   * Raise throughput one step: the first datacenter or energy producer of
   * yours the engine will upgrade now, the limiting side first. False when
   * none can be (the materials are short); the caller waits and tries again.
   */
  raiseThroughput(f: Frame = this.frame()): boolean {
    const order: InfraKind[] = f.compute.limiter === "energy" ? ["energy_producer", "datacenter"] : ["datacenter", "energy_producer"];
    for (const infra of order) {
      for (const b of f.bodies) {
        if (b.owner !== "you") continue;
        if (b.infrastructure?.find((i) => i.kind === infra)?.upgrade?.enabled) {
          this.upgrade(b.id, infra);
          return true;
        }
      }
    }
    return false;
  }

  /** A snapshot to come back to. */
  save(): string {
    return this.sim.save();
  }
}

/** A new game on a fresh engine. The opening by default, as the engine's own default is. */
export function newGame(mode: MatchMode = "opening", { seed = SEED, rivals }: NewGame = {}): Play {
  const sim = engine();
  sim.newGame(seed, mode, mode === "opening" ? undefined : (rivals ?? ["easy"]));
  return new Play(sim);
}

/** A game on a fresh engine from a snapshot (a save of a game played earlier). */
export function fromSave(snapshot: string): Play {
  const sim = engine();
  sim.load(snapshot);
  return new Play(sim);
}

/**
 * A full game against one standard rival, played for real to the Analytical
 * model: colonies until training has the worlds it needs, the datacenter and
 * the energy that feeds it raised until it has the throughput, then the
 * training run to its end. Agents and research are open; none deployed or
 * started. Played once per test file; every call is a fresh engine loaded
 * from that game's save, free to be played on.
 */
export function analytical(): Play {
  if (!analyticalSave) {
    // On this seed the first blockade cuts one colony just after Analytical.
    const game = newGame("full", { seed: 8, rivals: ["standard"] });
    for (let i = 0; i < 80; i++) {
      const f = game.frame();
      const t = f.training_option;
      if (!t || t.enabled) break;
      if (t.owned_worlds < t.required_worlds) game.claimNext();
      else if (!game.raiseThroughput(f)) game.step(20);
    }
    game.order({ type: "start_training" });
    game.until((f) => f.model.tier >= 2, 2000, "the Analytical model");
    analyticalSave = game.save();
  }
  return fromSave(analyticalSave);
}
let analyticalSave: string | null = null;

/** The first frame of a new game, cloned so a test may shape it. */
export function firstFrame(mode: MatchMode = "opening", opts: NewGame = {}): Frame {
  return structuredClone(newGame(mode, opts).frame());
}

/**
 * A game nobody plays on your side, stepped tick by tick until `when` holds:
 * the bots' own moves bring the state about (a rival run, an attack on your
 * worlds, your defeat). The frame is cloned, so a test may shape it. `every`
 * looks only every so many ticks, for a state that lasts once it comes.
 */
export function idleUntil(mode: MatchMode, rivals: readonly Personality[], when: (f: Frame) => boolean, what: string, max = 4000, every = 1): Frame {
  // the same state is asked for by several tests of a file: play to it once
  const key = `${mode}|${rivals.join(",")}|${what}`;
  let f = reached.get(key);
  if (!f) {
    f = newGame(mode, { rivals }).until(when, max, what, every);
    reached.set(key, f);
  }
  return structuredClone(f);
}
const reached = new Map<string, Frame>();

/**
 * A game a few minutes in where you have done nothing but survey: every world
 * a probe could reach is surveyed, so the rivals' worlds are known by owner.
 * Cloned, so a test may shape it.
 */
export function surveyedAll(mode: MatchMode = "full", rivals: readonly Personality[] = ["standard"]): Frame {
  const key = `${mode}|${rivals.join(",")}|surveyed all`;
  let f = reached.get(key);
  if (!f) {
    f = newGame(mode, { rivals }).surveyAll();
    reached.set(key, f);
  }
  return structuredClone(f);
}
