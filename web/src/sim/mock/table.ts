/**
 * Mock table: the system for three and four seats, laid out like the engine's
 * districts (crates/starforge-content/src/skirmish.rs). Each seat gets a
 * rotational sector with its home, a moon, and one each of the barren, gas
 * giant, belt, ice and volcanic worlds (and a habitable world in a full match);
 * the three singular sites sit in the shared core. The seed sets the phase and
 * shuffles which seat gets which sector, so body ids describe sectors, not
 * seats. The UI never imports this file.
 */
import type { BodyKind, Level3, Orbit, Traits } from "../contract";
import { mulberry32 } from "../../lib/rng";
import { PLAIN_YIELDS, withYields } from "./rules";
import type { SkGenBody } from "./skirmish";
import { spreadPhases } from "./system";

/** Homeworld names by player id (the engine's seats). */
export const HOME_NAMES: readonly string[] = ["Helios", "Antares", "Vega", "Altair"];

export interface TableGenBody extends SkGenBody {
  /** The player whose homeworld this is; null elsewhere. */
  home_of: number | null;
}

const SECTOR_KINDS: ReadonlyArray<[BodyKind, string, number, number]> = [
  ["moon", "Spark", 48, 0],
  ["barren_world", "Flint", 680, 5000],
  ["gas_giant", "Cirrus", 525, 22000],
  ["asteroid_cluster", "Amber Belt", 420, 33000],
  ["ice_world", "Frost", 350, 49000],
  ["volcanic_world", "Cinder", 260, 61000],
  ["habitable_planet", "Dawn", 200, 70000],
];

/** Bodies for `seats` players (3 or 4): 24/27 at three seats and 31/35 at four (skirmish/full). */
export function generateTable(seed: number, seats: number, full: boolean): TableGenBody[] {
  const rng = mulberry32(seed ^ 0x5eed7ab1);
  const phase = Math.floor(rng() * 360000);
  const orbit = (radius: number, angle: number): Orbit => ({
    parent: null,
    radius,
    phase_mdeg: (phase + angle) % 360000,
    // stage 10C: about three times faster than before
    period_ticks: Math.round((480 + Math.floor((radius * radius) / 56)) / 3),
  });
  const lv = (): Level3 => (["low", "medium", "high"] as const)[Math.floor(rng() * 3) % 3]!;
  const roll = (kind: BodyKind, t: Partial<Traits> = {}): Traits => ({
    yields: PLAIN_YIELDS,
    richness: t.richness ?? lv(),
    energy_potential: t.energy_potential ?? lv(),
    build_capacity: t.build_capacity ?? lv(),
    hazard: kind === "volcanic_world",
    remnant: t.remnant ?? false,
  });
  // which seat sits in which sector
  const occupants = Array.from({ length: seats }, (_, i) => i + 1);
  for (let i = occupants.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [occupants[i], occupants[j]] = [occupants[j]!, occupants[i]!];
  }
  const angle = (sector: number) => sector * Math.floor(360000 / seats);
  const out: TableGenBody[] = [];
  const blank = { is_home: false, owner: null, site: null, garrison: 0, home_of: null } as const;
  const homeTraits: Traits = { yields: PLAIN_YIELDS, richness: "medium", energy_potential: "medium", build_capacity: "medium", hazard: false, remnant: false };
  occupants.forEach((seat, sector) => {
    out.push({
      ...blank,
      id: sector + 1,
      name: HOME_NAMES[seat - 1] ?? `Home ${seat}`,
      kind: "habitable_planet",
      orbit: orbit(760, angle(sector)),
      traits: { ...homeTraits },
      is_home: seat === 1,
      owner: seat === 1 ? "you" : "rival",
      garrison: 40,
      home_of: seat,
    });
  });
  for (const [kind, name, radius, offset] of SECTOR_KINDS) {
    if (kind === "habitable_planet" && !full) continue;
    // one prototype per kind, so every sector gets the same world
    const proto: Traits =
      kind === "moon"
        ? roll(kind, { energy_potential: "high", richness: "low" })
        : kind === "barren_world"
          ? roll(kind, { energy_potential: "low", richness: "high", build_capacity: "medium" })
          : kind === "gas_giant"
            ? roll(kind, { energy_potential: "high" })
            : kind === "asteroid_cluster"
              ? roll(kind, { richness: "high" })
              : roll(kind);
    for (let sector = 0; sector < seats; sector++) {
      const o: Orbit =
        kind === "moon"
          ? { ...orbit(radius, angle(sector)), parent: sector + 1, period_ticks: 180 }
          : orbit(radius, angle(sector) + offset);
      out.push({ ...blank, id: out.length + 1, name: `${name} ${sector + 1}`, kind, orbit: o, traits: { ...proto } });
    }
  }
  const core: ReadonlyArray<[BodyKind, string, SkGenBody["site"], number, number]> = [
    ["ice_world", "Orison", "dormant_array", 60, 0],
    ["asteroid_cluster", "Silver Belt", "deep_vein", 85, 120000],
    ["volcanic_world", "Ember", "tidal_furnace", 110, 240000],
  ];
  for (const [kind, name, site, radius, a] of core) {
    const array = site === "dormant_array";
    out.push({
      ...blank,
      id: out.length + 1,
      name,
      kind,
      orbit: orbit(radius, a),
      traits: roll(kind, array ? { remnant: true, build_capacity: "high" } : kind === "asteroid_cluster" ? { richness: "high" } : { energy_potential: "high" }),
      site,
      garrison: array ? 30 : 0,
    });
  }
  // stage 10C: the homes keep their sectors' angles; every other world starts anywhere on its orbit
  spreadPhases(out, seed, (b) => b.home_of !== null);
  for (const b of out) b.traits = withYields(b.traits, b.kind, seed, b.id, { home: b.home_of !== null, site: b.site });
  return out;
}
