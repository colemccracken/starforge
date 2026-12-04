import type { SimClient } from "./client";
import { WasmSim } from "./wasm";

/** The page could not load its engine. There is no other sim to fall back to. */
export class EngineMissing extends Error {
  constructor(readonly why: string) {
    super(`The game engine did not load (${why}).`);
    this.name = "EngineMissing";
  }
}

/**
 * The local game is the real WebAssembly engine, in development as in a
 * published build: /starforge.wasm, or `EngineMissing` saying why it did not
 * load (in development, it is built with `make wasm` at the repo root).
 */
export async function chooseSim(
  url = `${import.meta.env.BASE_URL}starforge.wasm`,
  load: (url: string) => Promise<SimClient> = (u) => WasmSim.fromUrl(u),
): Promise<SimClient> {
  try {
    return await load(url);
  } catch (err) {
    throw new EngineMissing(err instanceof Error ? err.message : String(err));
  }
}
