import type { SimClient } from "./client";
import { MockSim } from "./mock/mock";
import { WasmSim } from "./wasm";

export type SimPreference = "auto" | "mock" | "wasm";

export function simPreference(search: string): SimPreference {
  const v = new URLSearchParams(search).get("sim");
  return v === "mock" || v === "wasm" ? v : "auto";
}

/**
 * Use the real WebAssembly sim when /starforge.wasm loads, otherwise the mock.
 * `?sim=mock` forces the mock; `?sim=wasm` refuses to fall back silently.
 */
export async function chooseSim(pref: SimPreference, url = `${import.meta.env.BASE_URL}starforge.wasm`): Promise<{ sim: SimClient; note: string | null }> {
  if (pref === "mock") return { sim: new MockSim(), note: "Mock forced by ?sim=mock." };
  try {
    const sim = await WasmSim.fromUrl(url);
    return { sim, note: null };
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    if (pref === "wasm") console.error("[starforge] ?sim=wasm requested but the module failed to load:", err);
    else console.info("[starforge] wasm sim unavailable, using mock:", why);
    return {
      sim: new MockSim(),
      note: pref === "wasm" ? `?sim=wasm failed (${why}); running the mock.` : `No wasm module (${why}); running the mock.`,
    };
  }
}
