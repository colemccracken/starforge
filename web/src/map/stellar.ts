import type { Palette } from "./palette";
import type { StarKind } from "../sim/contract";

type Pigment = Extract<keyof Palette, `star${string}`>;

// Compress the range of main-sequence radii to keep the inner orbits readable.
const families = {
  F: { label: "Yellow-white star", core: "starWhite", glow: "starCool", scale: 1.32 },
  G: { label: "Yellow dwarf", core: "starCore", glow: "starGlow", scale: 1.08 },
  K: { label: "Orange dwarf", core: "starWarm", glow: "starOrange", scale: 0.90 },
  M: { label: "Red dwarf", core: "starPeach", glow: "starRed", scale: 0.72 },
} as const satisfies Record<string, { label: string; core: Pigment; glow: Pigment; scale: number }>;

// Older hosts can send the family without a spectral subclass.
const defaultClass: Record<StarKind, string> = {
  red_dwarf: "M5", orange_dwarf: "K5", yellow_dwarf: "G5", yellow_white: "F5",
};

export function stellarProfile(type?: string, kind?: StarKind) {
  type ??= kind ? defaultClass[kind] : "G5";
  const family = families[type[0] as keyof typeof families] ?? families.G;
  const subclass = Number(type[1]);
  return { ...family, scale: family.scale - (Number.isInteger(subclass) ? subclass : 5) * 0.015 };
}
