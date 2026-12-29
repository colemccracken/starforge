/**
 * The map reads its colours from the same CSS tokens as the HUD, so there is
 * exactly one palette. Read once after styles load.
 */

export interface Palette {
  ink0: string;
  ink1: string;
  ink2: string;
  ivory1: string;
  ivory2: string;
  ivory3: string;
  ivory4: string;
  energy: string;
  capacity: string;
  throughput: string;
  ascend: string;
  success: string;
  alert: string;
  empire: string;
  strike: string;
  strikeGlow: string;
  dead: string;
  starCore: string;
  starGlow: string;
  starRed: string;
  starOrange: string;
  starPeach: string;
  starWhite: string;
  starWarm: string;
  starCool: string;
  night: string;
  atmosphere: string;
  frost: string;
  iceBand: string;
  habitable: string;
  habitableLand: string;
  barren: string;
  volcanic: string;
  ember: string;
  ice: string;
  moon: string;
  asteroid: string;
  giantWarm: string;
  giantCool: string;
  fontSerif: string;
  fontSans: string;
  fontMono: string;
}

const FALLBACK: Palette = {
  ink0: "#07090d",
  ink1: "#0c0f15",
  ink2: "#12161f",
  ivory1: "#eee7d6",
  ivory2: "#bdb6a6",
  ivory3: "#8a8477",
  ivory4: "#5c584f",
  energy: "#edb25a",
  capacity: "#62a8e8",
  throughput: "#b9a4ff",
  ascend: "#d9ccff",
  success: "#7acb9b",
  alert: "#ef675c",
  empire: "#e8d7a8",
  strike: "#ffe2d4",
  strikeGlow: "#ff9678",
  dead: "#6d675e",
  starCore: "#fff4d6",
  starGlow: "#ffcf7a",
  starRed: "#ff7253",
  starOrange: "#ff9b52",
  starPeach: "#ffb798",
  starWhite: "#fffefd",
  starWarm: "#ffe4be",
  starCool: "#bed2ff",
  night: "#040509",
  atmosphere: "#aadceb",
  frost: "#ffffff",
  iceBand: "#7896aa",
  habitable: "#5f9c94",
  habitableLand: "#9fb27e",
  barren: "#a08f7b",
  volcanic: "#5e3f39",
  ember: "#f07a45",
  ice: "#c4dbe6",
  moon: "#9b978e",
  asteroid: "#8e8678",
  giantWarm: "#c9a57a",
  giantCool: "#8fa8c8",
  fontSerif: "Cormorant Garamond, Georgia, serif",
  fontSans: "IBM Plex Sans, Arial, sans-serif",
  fontMono: "IBM Plex Mono, Menlo, monospace",
};

const VARS: Record<keyof Palette, string> = {
  ink0: "--ink-0",
  ink1: "--ink-1",
  ink2: "--ink-2",
  ivory1: "--ivory-1",
  ivory2: "--ivory-2",
  ivory3: "--ivory-3",
  ivory4: "--ivory-4",
  energy: "--energy",
  capacity: "--capacity",
  throughput: "--throughput",
  ascend: "--ascend",
  success: "--success",
  alert: "--alert",
  empire: "--empire",
  strike: "--strike",
  strikeGlow: "--strike-glow-hex",
  dead: "--dead",
  starCore: "--star-core",
  starGlow: "--star-glow",
  starRed: "--star-red",
  starOrange: "--star-orange",
  starPeach: "--star-peach",
  starWhite: "--star-white",
  starWarm: "--star-warm",
  starCool: "--star-cool",
  night: "--pigment-night",
  atmosphere: "--pigment-atmosphere",
  frost: "--pigment-frost",
  iceBand: "--pigment-ice-band",
  habitable: "--pigment-habitable",
  habitableLand: "--pigment-habitable-land",
  barren: "--pigment-barren",
  volcanic: "--pigment-volcanic",
  ember: "--pigment-ember",
  ice: "--pigment-ice",
  moon: "--pigment-moon",
  asteroid: "--pigment-asteroid",
  giantWarm: "--pigment-giant-warm",
  giantCool: "--pigment-giant-cool",
  fontSerif: "--font-serif",
  fontSans: "--font-sans",
  fontMono: "--font-mono",
};

export function paletteToken(key: keyof Palette): string {
  return `var(${VARS[key]})`;
}

export function readPalette(el: Element = document.documentElement): Palette {
  const cs = getComputedStyle(el);
  const out = { ...FALLBACK };
  for (const key of Object.keys(VARS) as Array<keyof Palette>) {
    const v = cs.getPropertyValue(VARS[key]).trim();
    if (v) out[key] = v;
  }
  return out;
}

/** Parse #rrggbb into [r, g, b]. */
export function hexRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  const n = parseInt(full.slice(0, 6), 16);
  if (Number.isNaN(n)) return [200, 200, 200];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgba(hex: string, a: number): string {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

/** Mix towards white (amount > 0) or towards deep ink (amount < 0). */
export function shade(hex: string, amount: number, alpha = 1): string {
  const [r, g, b] = hexRgb(hex);
  const target = amount >= 0 ? [255, 250, 240] : [4, 5, 9];
  const t = Math.min(1, Math.abs(amount));
  const mix = (c: number, d: number) => Math.round(c + (d - c) * t);
  return `rgba(${mix(r, target[0]!)},${mix(g, target[1]!)},${mix(b, target[2]!)},${alpha})`;
}
