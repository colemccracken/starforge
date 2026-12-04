import { describe, expect, it } from "vitest";
import { EngineMissing, chooseSim } from "./select";
import { engine } from "../test/engine";

const missing = () => Promise.reject(new Error("404"));

describe("choosing the sim", () => {
  it("uses the engine when it loads", async () => {
    const real = engine();
    expect(await chooseSim("/starforge.wasm", () => Promise.resolve(real))).toBe(real);
  });

  it("has nothing to fall back to: a missing engine is said, in development as in a published build", async () => {
    const err = await chooseSim("/starforge.wasm", missing).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EngineMissing);
    expect((err as EngineMissing).why).toBe("404");
  });
});
