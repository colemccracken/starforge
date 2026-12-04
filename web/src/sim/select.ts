import type { SimClient } from "./client";
import { MockSim } from "./mock/mock";
import { WasmSim } from "./wasm";

export type SimPreference = "auto" | "mock" | "wasm";

export function simPreference(search: string): SimPreference {
  const v = new URLSearchParams(search).get("sim");
  return v === "mock" || v === "wasm" ? v : "auto";
}

/** A published build could not load its engine. Never answered with the mock. */
export class EngineMissing extends Error {
  constructor(readonly why: string) {
    super(`The game engine did not load (${why}).`);
    this.name = "EngineMissing";
  }
}

/**
 * Use the real WebAssembly sim when /starforge.wasm loads. In development a
 * missing module falls back to the mock, with a note. A published build
 * (`strict`) throws `EngineMissing` instead: the mock's rules are not the
 * game's, so a site deployed without its engine must say so, not play on.
 * `?sim=mock` forces the mock either way.
 */
export async function chooseSim(
  pref: SimPreference,
  url = `${import.meta.env.BASE_URL}starforge.wasm`,
  strict: boolean = import.meta.env.PROD,
  load: (url: string) => Promise<SimClient> = (u) => WasmSim.fromUrl(u),
): Promise<{ sim: SimClient; note: string | null }> {
  if (pref === "mock") return { sim: new MockSim(), note: "Mock forced by ?sim=mock." };
  try {
    const sim = await load(url);
    return { sim, note: null };
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    if (strict) throw new EngineMissing(why);
    if (pref === "wasm") console.error("[starforge] ?sim=wasm requested but the module failed to load:", err);
    else console.info("[starforge] wasm sim unavailable, using mock:", why);
    return {
      sim: new MockSim(),
      note: pref === "wasm" ? `?sim=wasm failed (${why}); running the mock.` : `No wasm module (${why}); running the mock.`,
    };
  }
}
