/**
 * Colours and motion for the world view, read from the design tokens: the
 * map pigments in tokens.css and the globe tokens in world.css.
 */
import type { Owner } from "../sim/contract";
import { hexRgb, readPalette, type Palette } from "../map/palette";
import { DEFAULT_FILL, type WorldFill } from "./zoom";
import { PAL, PAL_SIZE } from "./shaders";

export interface WorldTokens {
  map: Palette;
  /** The rival's colour (the player's is map.empire). Read through ownerColour(). */
  rival: string;
  /** The third and fourth players' colours (slots 2 and 3). Read through ownerColour(). */
  players: readonly [string, string];
  /** Rare materials (tokens.css --rare): the deep vein's rose. */
  rare: string;
  oceanDeep: string;
  desert: string;
  highland: string;
  cloud: string;
  dust: string;
  ore: string;
  aurora: string;
  remnant: string;
  shimmer: string;
  scar: string;
  /** Camera move into or out of a world, ms. */
  durMove: number;
  fill: WorldFill;
}

const FALLBACK = {
  oceanDeep: "#244a52",
  desert: "#b3a07a",
  highland: "#8c8a72",
  cloud: "#ece8de",
  dust: "#b89f7e",
  ore: "#c48a58",
  aurora: "#8fd1b6",
  remnant: "#e0566c",
  shimmer: "#c8d6e6",
  scar: "#3a3029",
  rival: "#18a0b8",
  rare: "#d39cc0",
};

/** The owner colours, without reading the whole world palette (the map uses this). */
export interface OwnerColours {
  you: string;
  /** The duel's rival: colour slot 1. */
  rival: string;
  /** Every player's colour by slot (tokens.css --player-N): 0 you, 1 the rival teal, 2 orchid, 3 citron. */
  slots: readonly [string, string, string, string];
}

const SLOT_FALLBACK = ["#e8d7a8", "#18a0b8", "#a866e8", "#a5cf45"] as const;

export function readOwnerColours(el: Element = document.documentElement, map: Palette = readPalette(el)): OwnerColours {
  const cs = getComputedStyle(el);
  const rival = readVar(cs, "--owner-rival", FALLBACK.rival);
  return {
    you: map.empire,
    rival,
    slots: [map.empire, rival, readVar(cs, "--player-2", SLOT_FALLBACK[2]), readVar(cs, "--player-3", SLOT_FALLBACK[3])],
  };
}

/**
 * The one place an owner becomes a colour: brass for the player, the
 * holder's slot colour for anyone else (teal when the sim does not say
 * which player), null for nobody. Rings, glyphs, captions and globe lights
 * all ask here, so a rival-held world never borrows the player's brass, and
 * one opponent's world never borrows another's colour.
 */
export function ownerColour(c: OwnerColours, owner: Owner | null, slot?: number | null): string | null {
  if (owner === "you") return c.you;
  if (owner !== "rival") return null;
  return slot === 2 || slot === 3 ? c.slots[slot] : c.rival;
}

export function ownerColours(t: WorldTokens): OwnerColours {
  return { you: t.map.empire, rival: t.rival, slots: [t.map.empire, t.rival, t.players[0], t.players[1]] };
}

function readVar(cs: CSSStyleDeclaration, name: string, fallback: string): string {
  const v = cs.getPropertyValue(name).trim();
  return v || fallback;
}

function readMs(cs: CSSStyleDeclaration, name: string, fallback: number): number {
  const v = cs.getPropertyValue(name).trim();
  if (!v) return fallback;
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return fallback;
  return v.endsWith("ms") ? n : v.endsWith("s") ? n * 1000 : n;
}

function readNum(cs: CSSStyleDeclaration, name: string, fallback: number): number {
  const n = parseFloat(cs.getPropertyValue(name));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function readWorldTokens(el: Element = document.documentElement): WorldTokens {
  const cs = getComputedStyle(el);
  const map = readPalette(el);
  return {
    map,
    rival: readOwnerColours(el, map).rival,
    players: [readVar(cs, "--player-2", SLOT_FALLBACK[2]), readVar(cs, "--player-3", SLOT_FALLBACK[3])],
    rare: readVar(cs, "--rare", FALLBACK.rare),
    oceanDeep: readVar(cs, "--globe-ocean-deep", FALLBACK.oceanDeep),
    desert: readVar(cs, "--globe-desert", FALLBACK.desert),
    highland: readVar(cs, "--globe-highland", FALLBACK.highland),
    cloud: readVar(cs, "--globe-cloud", FALLBACK.cloud),
    dust: readVar(cs, "--globe-dust", FALLBACK.dust),
    ore: readVar(cs, "--globe-ore", FALLBACK.ore),
    aurora: readVar(cs, "--globe-aurora", FALLBACK.aurora),
    remnant: readVar(cs, "--globe-remnant", FALLBACK.remnant),
    shimmer: readVar(cs, "--globe-shimmer", FALLBACK.shimmer),
    scar: readVar(cs, "--globe-scar", FALLBACK.scar),
    durMove: readMs(cs, "--dur-world", 900),
    fill: {
      planet: readNum(cs, "--world-fill-planet", DEFAULT_FILL.planet),
      giant: readNum(cs, "--world-fill-giant", DEFAULT_FILL.giant),
      moon: readNum(cs, "--world-fill-moon", DEFAULT_FILL.moon),
      rocks: readNum(cs, "--world-fill-rocks", DEFAULT_FILL.rocks),
    },
  };
}

/**
 * The shader palette as a flat Float32Array (rgb 0..1 per slot). The EMPIRE
 * slot is the holder's colour, so marks drawn with it follow the owner.
 */
export function shaderPalette(t: WorldTokens, warmGiant: boolean, owner: Owner | null = "you", slot: number | null = null): Float32Array {
  const m = t.map;
  const out = new Float32Array(PAL_SIZE * 3);
  const set = (slot: number, hex: string) => {
    const [r, g, b] = hexRgb(hex);
    out[slot * 3] = r / 255;
    out[slot * 3 + 1] = g / 255;
    out[slot * 3 + 2] = b / 255;
  };
  set(PAL.NIGHT, m.night);
  set(PAL.IVORY, m.ivory1);
  set(PAL.ATMO, m.atmosphere);
  set(PAL.OCEAN, m.habitable);
  set(PAL.OCEAN_DEEP, t.oceanDeep);
  set(PAL.LAND, m.habitableLand);
  set(PAL.DESERT, t.desert);
  set(PAL.HIGHLAND, t.highland);
  set(PAL.FROST, m.frost);
  set(PAL.CLOUD, t.cloud);
  set(PAL.BARREN, m.barren);
  set(PAL.DUST, t.dust);
  set(PAL.VOLCANIC, m.volcanic);
  set(PAL.EMBER, m.ember);
  set(PAL.ICE, m.ice);
  set(PAL.CREVASSE, m.iceBand);
  set(PAL.MOON, m.moon);
  set(PAL.ROCK, m.asteroid);
  set(PAL.GIANT, warmGiant ? m.giantWarm : m.giantCool);
  set(PAL.ORE, t.ore);
  set(PAL.AURORA, t.aurora);
  set(PAL.REMNANT, t.remnant);
  set(PAL.SHIMMER, t.shimmer);
  set(PAL.ENERGY, m.energy);
  set(PAL.CAPACITY, m.capacity);
  set(PAL.EMPIRE, ownerColour(ownerColours(t), owner, slot) ?? m.empire);
  set(PAL.RARE, t.rare);
  set(PAL.SUN, m.starCore);
  set(PAL.OBSCURE, m.ivory3);
  set(PAL.ALERT, m.alert);
  set(PAL.SCAR, t.scar);
  return out;
}
