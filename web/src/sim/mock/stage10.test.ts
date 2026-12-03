/**
 * Stage 10 in the mock: fast probes, recycling, mining focus, no capital (a
 * player is out the moment they hold no worlds; the last player holding a
 * world wins by conquest), relays that just work, faster orbits spread by the
 * seed, versioned saves, and every preset through the checks.
 */
import { describe, expect, it } from "vitest";
import type { Body, Frame, Infra, InfraKind, Material, Resources } from "../contract";
import { SimError } from "../client";
import { absolutePosition, indexBodies } from "../../lib/orbit";
import { checkFrame, checkStage10 } from "./frameCheck";
import { MockSim, SAVE_VERSION } from "./mock";
import { PRESETS, PRESET_SEED, applyPreset } from "./presets";
import * as R from "./rules";
import { SK, generateSkirmish } from "./skirmish";
import { generateSystem } from "./system";
import { generateTable } from "./table";
import * as E from "./escalation";
import * as W from "./war";

const frame = (sim: MockSim): Frame => sim.frame(0);
const view = (f: Frame, id: number): Body => f.bodies.find((b) => b.id === id)!;
const infra = (b: Body, kind: InfraKind): Infra => b.infrastructure!.find((i) => i.kind === kind)!;
const since = (sim: MockSim, from: number) => sim.frame(from).events;
const preset = (name: string) => {
  const sim = new MockSim(PRESET_SEED);
  const res = applyPreset(sim, name);
  if (res.after) sim.step(res.after);
  return { sim, res };
};
const half = (r: Resources | null | undefined): Resources => ({
  common: Math.floor(((r?.common ?? 0) * R.RECYCLE_SHARE) / 100),
  volatiles: Math.floor(((r?.volatiles ?? 0) * R.RECYCLE_SHARE) / 100),
  rare: Math.floor(((r?.rare ?? 0) * R.RECYCLE_SHARE) / 100),
});
const quiet = (sim: MockSim): MockSim => {
  sim.debugQuietRival();
  sim.debugHoldFire();
  return sim;
};
const homeOf = (sim: MockSim, player: number) => sim.debugState.bodies.find((b) => b.home_of === player || (b.home_of === undefined && player === 1 && b.is_home))!;
const take = (sim: MockSim, bodyId: number, by: "you" | "rival" | number) => {
  sim.debugForces(bodyId, { ships: 0, troops: 0 });
  sim.debugContest(bodyId, by, "hold", { ships: 3, troops: 3 }, 1);
  sim.step(2);
};

describe("fast probes", () => {
  it("a skirmish probe takes about a quarter of a colony package's time on the same route, never under the floor", () => {
    const sim = new MockSim(PRESET_SEED, "skirmish");
    const f0 = frame(sim);
    const targets = f0.bodies.filter((b) => b.survey);
    expect(targets.length).toBeGreaterThan(3);
    // the same tick, the same origin: mark them surveyed to read the colony package's time
    const probes = new Map(targets.map((b) => [b.id, b.survey!.ticks]));
    for (const b of sim.debugState.bodies) if (probes.has(b.id)) b.intel = "surveyed";
    const f1 = frame(sim);
    let compared = 0;
    for (const [id, probe] of probes) {
      const claim = view(f1, id).claim;
      if (!claim) continue;
      compared++;
      expect(probe, view(f1, id).name).toBe(Math.max(SK.probeFloor, Math.round(claim.ticks / 4)));
      expect(probe * 3).toBeLessThan(claim.ticks);
    }
    expect(compared).toBeGreaterThan(3);
  });

  it("the probe in flight arrives in the time it promised", () => {
    const sim = new MockSim(PRESET_SEED);
    const n = frame(sim).bodies.find((b) => b.survey?.enabled)!;
    const ticks = n.survey!.ticks;
    expect(sim.command({ type: "survey", target: n.id }).ok).toBe(true);
    expect(frame(sim).transits[0]!.arrive_tick - frame(sim).tick).toBe(ticks);
    expect(R.surveyTicks(1000)).toBe(Math.round(R.claimTicks(1000) / 4));
    expect(R.probeTicks(8)).toBe(R.PROBE_FLOOR);
  });
});

describe("mining focus", () => {
  it("each option states what the mine would bring in, by the world's yields, the level and the rules' table", () => {
    const sim = new MockSim(PRESET_SEED);
    const home = frame(sim).bodies.find((b) => b.is_home)!;
    expect(home.traits!.yields).toEqual(R.HOME_YIELDS);
    expect(home.traits!.richness).toBe("high");
    const mine = infra(home, "mining_site");
    expect(mine.level).toBe(1);
    expect(home.mining!.map((o) => o.material)).toEqual(["common", "volatiles", "rare"]);
    for (const o of home.mining!) {
      const y = home.traits!.yields[o.material];
      expect(o.income[o.material], o.material).toBe(R.minePerLevel(o.material, y));
      expect(o.enabled).toBe(true);
    }
    // a new mine starts on the world's best material
    expect(home.mining!.filter((o) => o.active).map((o) => o.material)).toEqual([R.bestMaterial(home.traits!.yields)]);
    expect(R.MINE_PER_LEVEL).toEqual({ common: { low: 2, medium: 4, high: 7 }, volatiles: { low: 1, medium: 3, high: 5 }, rare: { low: 1, medium: 2, high: 4 } });
  });

  it("set_mining is decided at once and free, says so in an event, and (stage 12) the income follows once the mine retools", () => {
    const { sim, res } = preset("mine-choice");
    let f = frame(sim);
    checkFrame(f, "mine-choice", "full");
    const forge = view(f, res.select!);
    expect(f.income.rare).toBe(0);
    expect(f.stockpiles.rare).toBeLessThan(10);
    expect(forge.mining!.find((o) => o.active)!.material).toBe("common");
    const rare = forge.mining!.find((o) => o.material === "rare")!;
    expect(rare.income.rare).toBeGreaterThan(0);
    expect(rare.enabled).toBe(true);
    // the best mine for rare among yours is this one
    for (const b of f.bodies.filter((x) => x.mining)) expect(b.mining!.find((o) => o.material === "rare")!.income.rare).toBeLessThanOrEqual(rare.income.rare);
    const order = { type: "set_mining" as const, body: forge.id, material: "rare" as Material };
    const p = sim.preview(order);
    expect(p.ok && [p.preview.enabled, p.preview.cost]).toEqual([true, { common: 0, volatiles: 0, rare: 0 }]);
    const stock = { ...sim.debugState.stockpiles };
    const from = sim.debugState.next_event;
    expect(sim.command(order)).toEqual({ ok: true });
    expect(sim.debugState.stockpiles).toEqual(stock);
    f = frame(sim);
    const after = view(f, forge.id);
    expect(after.mining!.filter((o) => o.active).map((o) => o.material)).toEqual(["rare"]);
    // stage 12: the mine retools first, producing nothing
    expect(rare.retool_ticks).toBe(R.RETOOL_TICKS);
    expect(after.retooling_ticks).toBe(R.RETOOL_TICKS);
    expect(after.output!.income).toMatchObject({ rare: 0, common: 0 });
    expect(f.income.rare).toBe(0);
    expect(infra(after, "mining_site").effect!.stat).toBe("rare");
    const e = since(sim, from).find((x) => x.kind === "mining_changed")!;
    expect([e.body, e.infra, e.tone, e.text, e.data]).toEqual([forge.id, "mining_site", "info", `${forge.name}'s mine now works rare materials.`, { material: "rare" }]);
    // the retool runs its course, then the next tick brings the rare in
    sim.step(R.RETOOL_TICKS);
    expect(sim.debugState.stockpiles.rare).toBe(stock.rare);
    expect(view(frame(sim), forge.id).retooling_ticks).toBeNull();
    expect(view(frame(sim), forge.id).output!.income).toMatchObject({ rare: rare.income.rare, common: 0 });
    sim.step(1);
    expect(sim.debugState.stockpiles.rare).toBe(stock.rare + rare.income.rare);
    // the active choice again is a no-op, with no event
    const again = sim.debugState.next_event;
    expect(sim.command(order)).toEqual({ ok: true });
    expect(since(sim, again).some((x) => x.kind === "mining_changed")).toBe(false);
    checkFrame(frame(sim), "rare", "full");
  });

  it("refuses a world without a mine, or not yours", () => {
    const sim = quiet(new MockSim(PRESET_SEED, "skirmish"));
    const neutral = sim.debugState.bodies.find((b) => b.owner == null && b.owner_id == null)!;
    const r = sim.command({ type: "set_mining", body: neutral.id, material: "rare" });
    expect(r.ok).toBe(false);
    const home = homeOf(sim, 1);
    sim.debugLevel(home.id, "mining_site", 0);
    const none = sim.command({ type: "set_mining", body: home.id, material: "rare" });
    expect(none.ok ? null : none.message).toBe("Build a mining site here first.");
    expect(view(frame(sim), home.id).mining).toBeNull();
  });

  it("survives a save", () => {
    const { sim, res } = preset("mine-choice");
    sim.command({ type: "set_mining", body: res.select!, material: "volatiles" });
    const copy = new MockSim();
    copy.load(sim.save());
    expect(view(frame(copy), res.select!).mining!.find((o) => o.active)!.material).toBe("volatiles");
  });
});

describe("recycling", () => {
  it("tears an orbital installation down for half its cost: project, berth freed, refund paid, built again", () => {
    const { sim, res } = preset("orbit-full");
    const homeId = res.select!;
    let f = frame(sim);
    checkFrame(f, "orbit-full", "full");
    let h = view(f, homeId);
    expect(h.orbital_slots).toEqual({ total: W.WAR.homeSlots, used: W.WAR.homeSlots });
    const lattice = infra(h, "defense_lattice");
    expect(lattice.level).toBe(1);
    const opt = lattice.recycle!;
    expect(opt).toEqual({ refund: half(W.warPrice("defense_lattice", 1)), ticks: R.recycleTicks(1), enabled: true, reason: null });
    expect(opt.ticks).toBe(6);
    // a full orbit refuses a new installation; recycling is the way to a free berth
    const unbuilt = h.infrastructure!.find((i) => i.orbital && i.level === 0)!;
    expect(unbuilt.upgrade?.enabled).toBe(false);

    const order = { type: "recycle" as const, body: homeId, infra: "defense_lattice" as InfraKind };
    const p = sim.preview(order);
    expect(p.ok && p.preview).toMatchObject({ enabled: true, reason: null, cost: { common: 0, volatiles: 0, rare: 0 }, ticks: opt.ticks, detail: `Recovers ${E.amounts(opt.refund)}.` });

    // a twin that does not recycle: the difference in stock is the refund
    const twin = new MockSim();
    twin.load(sim.save());
    const from = sim.debugState.next_event;
    expect(sim.command(order)).toEqual({ ok: true });
    h = view(frame(sim), homeId);
    expect(infra(h, "defense_lattice").project).toEqual({ kind: "recycle", remaining_ticks: opt.ticks, total_ticks: opt.ticks });
    expect(infra(h, "defense_lattice").recycle).toMatchObject({ enabled: false, reason: "It is being recycled." });
    // the berth stays taken until the teardown ends
    expect(h.orbital_slots!.used).toBe(W.WAR.homeSlots);
    expect(since(sim, from).find((e) => e.kind === "project_started")!.text).toBe(`Recycling of defence lattice started on ${h.name}.`);
    checkFrame(frame(sim), "recycling", "full");

    sim.step(opt.ticks);
    twin.step(opt.ticks);
    f = frame(sim);
    h = view(f, homeId);
    const gone = infra(h, "defense_lattice");
    expect([gone.level, gone.condition, gone.project, gone.recycle]).toEqual([0, null, null, null]);
    expect(gone.upgrade?.enabled).toBe(true);
    expect(h.orbital_slots!.used).toBe(W.WAR.homeSlots - 1);
    expect(h.infrastructure!.find((i) => i.orbital && i.level === 0 && i.kind !== "defense_lattice")!.upgrade?.enabled).toBe(true);
    const s = sim.debugState.stockpiles;
    const t = twin.debugState.stockpiles;
    expect({ common: s.common - t.common, volatiles: s.volatiles - t.volatiles, rare: s.rare - t.rare }).toEqual(opt.refund);
    const done = since(sim, from).find((e) => e.kind === "infra_recycled")!;
    expect([done.body, done.infra, done.tone, done.actor]).toEqual([homeId, "defense_lattice", "good", "you"]);
    expect(done.text).toBe(`Defence lattice on ${h.name} recycled. Recovered ${E.amounts(opt.refund)}.`);
    checkFrame(f, "recycled", "full");
  });

  it("recycle-running shows the teardown under way", () => {
    const { sim, res } = preset("recycle-running");
    const h = view(frame(sim), res.select!);
    const l = infra(h, "defense_lattice");
    expect(l.project).toMatchObject({ kind: "recycle", total_ticks: R.recycleTicks(1) });
    expect(l.project!.remaining_ticks).toBeLessThan(l.project!.total_ticks);
    expect(l.recycle).toMatchObject({ enabled: false, reason: "It is being recycled." });
  });

  it("a surface installation in the opening, all its levels counted", () => {
    const sim = new MockSim(PRESET_SEED);
    sim.grant({ common: 5000, volatiles: 5000, rare: 5000 });
    const home = frame(sim).bodies.find((b) => b.is_home)!;
    sim.debugLevel(home.id, "datacenter", 3);
    const dc = infra(view(frame(sim), home.id), "datacenter");
    const spent = [1, 2, 3].map((lv) => R.upgradeCost("datacenter", lv)).reduce<Resources>(
      (a, c) => ({ common: a.common + c.common, volatiles: a.volatiles + c.volatiles, rare: a.rare + c.rare }),
      { common: 0, volatiles: 0, rare: 0 },
    );
    expect(dc.recycle).toEqual({ refund: half(spent), ticks: R.recycleTicks(3), enabled: true, reason: null });
    checkStage10(frame(sim), "opening datacenter");
  });

  it("is refused while work is under way, under attack, with units in production; null at level 0 and on others' worlds", () => {
    const { sim, res } = preset("orbit-full");
    const homeId = res.select!;
    sim.debugQueue(homeId, "warship", 1);
    let h = view(frame(sim), homeId);
    expect(infra(h, "shipyard_ring").recycle).toMatchObject({ enabled: false, reason: "Units are in production here." });
    sim.grant({ common: 5000, volatiles: 5000, rare: 5000 });
    expect(sim.command({ type: "upgrade", body: homeId, infra: "sensor_array" }).ok).toBe(true);
    h = view(frame(sim), homeId);
    expect(infra(h, "sensor_array").recycle).toMatchObject({ enabled: false, reason: "Work is under way on it." });
    sim.debugContest(homeId, "rival", "blockade", { ships: 3, troops: 0 });
    h = view(frame(sim), homeId);
    expect(infra(h, "defense_lattice").recycle).toMatchObject({ enabled: false, reason: "This world is under attack." });
    const refused = sim.command({ type: "recycle", body: homeId, infra: "defense_lattice" });
    expect(refused.ok ? null : refused.message).toBe("This world is under attack.");
    const f = frame(sim);
    for (const b of f.bodies) for (const i of b.infrastructure ?? []) if (i.level === 0 || b.owner !== "you") expect(i.recycle, `${b.name} ${i.kind}`).toBeNull();
    checkFrame(f, "refusals", "full");
  });
});

describe("no capital: out at zero worlds, the last holder wins by conquest", () => {
  it("two seats: losing a colony is not defeat; your last world taken is, at once, the taker named", () => {
    const sim = quiet(new MockSim(PRESET_SEED, "skirmish"));
    const home = homeOf(sim, 1);
    const colony = sim.debugState.bodies.find((b) => b.owner == null && b.owner_id == null && !b.traits.remnant && b.orbit.parent === null)!;
    sim.debugGive(colony.id, "you");
    take(sim, home.id, "rival");
    let f = frame(sim);
    checkFrame(f, "home lost");
    expect([f.players[0]!.defeated, f.match.outcome]).toEqual([false, null]);
    const from = sim.debugState.next_event;
    take(sim, colony.id, "rival");
    f = frame(sim);
    checkFrame(f, "last world lost");
    const evs = since(sim, from);
    const lost = evs.find((e) => e.kind === "world_lost")!;
    const out = evs.find((e) => e.kind === "player_defeated")!;
    expect([out.actor_id, out.target_id, out.tone, out.tick]).toEqual([1, 2, "bad", lost.tick]);
    expect(f.players[0]!.defeated).toBe(true);
    expect(f.match.outcome).toMatchObject({ winner: "rival", path: "conquest" });
  });

  it("two seats: the rival's last world taken wins by conquest, in the engine's words", () => {
    const sim = quiet(new MockSim(PRESET_SEED, "skirmish"));
    const theirs = homeOf(sim, 2) ?? sim.debugState.bodies.find((b) => b.rival_home)!;
    sim.debugStrip(2, theirs.id, "you");
    expect(frame(sim).match.outcome).toBeNull();
    const from = sim.debugState.next_event;
    take(sim, theirs.id, "you");
    const f = frame(sim);
    checkFrame(f, "rival out");
    expect(f.match.outcome).toMatchObject({ winner: "you", path: "conquest" });
    const evs = since(sim, from);
    expect(evs.find((e) => e.kind === "player_defeated")).toMatchObject({ actor_id: 2, target_id: 1 });
    expect(evs.find((e) => e.kind === "match_won")!.text).toBe("You hold the last worlds. The match ended by conquest.");
  });

  it("three seats: last-world-lost shows one opponent out, the taker named, and the match goes on", () => {
    const { sim, res } = preset("last-world-lost");
    const f = frame(sim);
    checkFrame(f, "last-world-lost");
    expect(f.match.players).toBe(3);
    const out = f.events.find((e) => e.kind === "player_defeated")!;
    expect(out.target_id).not.toBeNull();
    expect(f.players.find((p) => p.id === out.actor_id)).toMatchObject({ defeated: true, worlds: 0 });
    expect(sim.debugState.bodies.some((b) => b.owner_id === out.actor_id)).toBe(false);
    const sel = view(f, res.select!);
    expect(sel.in_sensor_range).toBe(true);
    expect(sel.owner_id).toBe(out.target_id);
    expect(f.match.outcome).toBeNull();
  });

  it("three seats: you win by conquest once both others hold nothing", () => {
    const sim = quiet(new MockSim(PRESET_SEED, "skirmish", ["standard", "aggressor"]));
    for (const p of [2, 3]) sim.debugStrip(p, homeOf(sim, p).id, 1);
    take(sim, homeOf(sim, 2).id, "you");
    let f = frame(sim);
    expect(f.players.find((p) => p.id === 2)!.defeated).toBe(true);
    expect(f.match.outcome).toBeNull();
    const from = sim.debugState.next_event;
    take(sim, homeOf(sim, 3).id, "you");
    f = frame(sim);
    checkFrame(f, "three seats won");
    expect(f.match.outcome).toMatchObject({ winner: "you", winner_id: 1, path: "conquest" });
    expect(since(sim, from).filter((e) => e.kind === "player_defeated").map((e) => [e.actor_id, e.target_id])).toEqual([[3, 1]]);
  });
});

describe("relays just work (10C)", () => {
  it("a claimed world arrives with its relay online: nothing to build, no berth", () => {
    const sim = quiet(new MockSim(PRESET_SEED, "full", ["standard"]));
    const home = homeOf(sim, 1);
    const target = sim.debugState.bodies.find((b) => b.owner == null && b.owner_id == null && !b.traits.remnant && !b.site && b.orbit.parent === null)!;
    sim.debugLaunch("claim", home.id, target.id, 2, "you");
    sim.step(3);
    const f = frame(sim);
    checkFrame(f, "claimed", "full");
    const b = view(f, target.id);
    expect(b.owner).toBe("you");
    expect([b.connected, b.relay]).toEqual([true, { status: "online", restore_ticks: null }]);
    expect(b.infrastructure!.some((i) => (i.kind as string) === "relay_uplink" || (i.kind as string) === "command_nexus")).toBe(false);
    expect(b.orbital_slots?.used ?? 0).toBe(0);
    expect(b.mining!.find((o) => o.active)!.material).toBe(R.bestMaterial(b.traits!.yields));
  });

  it("a raid cuts it for a while and it restores itself", () => {
    const { sim } = preset("sk-relay-cut");
    const cut = frame(sim).bodies.find((b) => b.owner === "you" && b.relay?.status === "cut")!;
    const left = cut.relay!.restore_ticks!;
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThanOrEqual(W.WAR.raidCutTicks);
    sim.step(left + 1);
    expect(view(frame(sim), cut.id).relay?.status).toBe("online");
  });
});

describe("orbits (10C): about three times faster, spread by the seed", () => {
  // the periods before stage 10, per generator
  const before = {
    opening: (r: number, moon: boolean) => (moon ? 110 + r * 2.2 : 900 * Math.pow(r / 330, 1.5)),
    skirmish: (r: number, moon: boolean) => (moon ? 540 : 580 * Math.pow(r / 75, 1.262)),
    table: (r: number, moon: boolean) => (moon ? 540 : 480 + Math.floor((r * r) / 56)),
  };

  it("every period is a third of what it was", () => {
    const systems = [
      ["opening", generateSystem(PRESET_SEED)],
      ["skirmish", generateSkirmish(PRESET_SEED)],
      ["table", generateTable(PRESET_SEED, 4, true)],
    ] as const;
    for (const [name, bodies] of systems) {
      for (const b of bodies) {
        const old = before[name](b.orbit.radius, b.orbit.parent !== null);
        expect(Math.abs(b.orbit.period_ticks * 3 - old), `${name} ${b.name}`).toBeLessThanOrEqual(2);
      }
    }
  });

  it("worlds start spread round the whole circle, differently per seed", () => {
    const gaps = (phases: number[]) => {
      const s = phases.map((p) => p / 1000).sort((a, b) => a - b);
      return s.map((p, i) => (i + 1 < s.length ? s[i + 1]! - p : 360 - p + s[0]!));
    };
    const starts: string[] = [];
    for (const seed of [1, 7, 42, PRESET_SEED, 99991]) {
      for (const bodies of [generateSystem(seed), generateSkirmish(seed), generateTable(seed, 3, false)]) {
        const free = bodies.filter((b) => b.orbit.parent === null);
        const g = gaps(free.map((b) => b.orbit.phase_mdeg));
        // no arc of more than two slices empty (homes keep their places, so allow those)
        expect(Math.max(...g)).toBeLessThan((2 * 360) / free.length + 40);
      }
      starts.push(generateSkirmish(seed).map((b) => b.orbit.phase_mdeg).join(","));
    }
    expect(new Set(starts).size).toBe(starts.length);
  });

  it("the frame's positions follow the faster periods", () => {
    const sim = new MockSim(PRESET_SEED);
    const f = frame(sim);
    const index = indexBodies(f.bodies);
    const home = f.bodies.find((b) => b.is_home)!;
    const a = absolutePosition(index, home.id, 0);
    const b = absolutePosition(index, home.id, home.orbit.period_ticks / 2);
    expect(Math.hypot(a.x + b.x, a.y + b.y)).toBeLessThan(1e-6 * home.orbit.radius + 1e-6);
    expect(home.orbit.period_ticks).toBe(300);
  });
});

describe("saves are versioned", () => {
  it("a save carries the version; one from before stage 10 is refused, in the engine's words", () => {
    const sim = new MockSim(PRESET_SEED, "skirmish");
    sim.step(20);
    const snap = JSON.parse(sim.save()) as Record<string, unknown>;
    expect(snap.version).toBe(SAVE_VERSION);
    expect(SAVE_VERSION).toBe(10);
    for (const old of [{ ...snap, version: 9 }, (({ version: _v, ...rest }) => rest)(snap)]) {
      const b = new MockSim();
      let err: unknown = null;
      try {
        b.load(JSON.stringify(old));
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(SimError);
      expect((err as SimError).code).toBe("invalid_snapshot");
      expect((err as SimError).message).toBe("invalid_snapshot: This save is from an earlier version of the game.");
    }
    // not a save at all is a different refusal
    expect(() => new MockSim().load("{}")).toThrow(/bad_snapshot/);
  });
});

describe("every preset, through the stage 10 checks", () => {
  it("the stage10 group is the brief's states", () => {
    expect(PRESETS.filter((p) => p.group === "stage10").map((p) => p.name)).toEqual([
      "mine-choice",
      "orbit-full",
      "recycle-running",
      "last-world-lost",
      "card-home",
      "card-contested",
      "card-neutral",
      // stage 12
      "mine-retooling",
    ]);
    const names = new Set(PRESETS.map((p) => p.name));
    for (const gone of ["fr-overdrive", "war-collapse", "war-rival-collapse", "war-relocating", "tb-capital-fell", "tb-relocating"]) expect(names.has(gone), gone).toBe(false);
  });

  for (const p of PRESETS) {
    it(`${p.name} keeps the contract`, () => {
      const { sim } = preset(p.name);
      const f = frame(sim);
      if (f.match.mode === "opening") checkStage10(f, p.name);
      else checkFrame(f, p.name, f.match.mode);
    });
  }

  it("card-home, card-contested and card-neutral show what they promise", () => {
    let r = preset("card-home");
    const home = view(frame(r.sim), r.res.select!);
    expect(home.owner).toBe("you");
    expect(home.orbital_slots!.used).toBe(home.orbital_slots!.total);
    expect(home.infrastructure!.filter((i) => i.level > 0).every((i) => i.recycle !== null)).toBe(true);
    expect(home.units!.some((u) => u.queued > 0)).toBe(true);
    r = preset("card-contested");
    const contested = view(frame(r.sim), r.res.select!);
    expect([contested.owner, contested.contest?.attacker]).toEqual(["you", "rival"]);
    expect(contested.infrastructure!.filter((i) => i.recycle).every((i) => !i.recycle!.enabled)).toBe(true);
    r = preset("card-neutral");
    const neutral = view(frame(r.sim), r.res.select!);
    expect([neutral.owner, neutral.intel, neutral.claim?.enabled]).toEqual([null, "surveyed", true]);
    expect(neutral.traits!.yields).toBeDefined();
  });
});
