import { describe, expect, it } from "vitest";
import { EngineMissing, chooseSim, simPreference } from "./select";
import { MockSim } from "./mock/mock";

const missing = () => Promise.reject(new Error("404"));

describe("choosing the sim", () => {
  it("reads the preference from the address", () => {
    expect(simPreference("?sim=mock")).toBe("mock");
    expect(simPreference("?sim=wasm")).toBe("wasm");
    expect(simPreference("?sim=other")).toBe("auto");
    expect(simPreference("")).toBe("auto");
  });

  it("falls back to the mock in development, and says so", async () => {
    const { sim, note } = await chooseSim("auto", "/starforge.wasm", false, missing);
    expect(sim).toBeInstanceOf(MockSim);
    expect(note).toContain("running the mock");
  });

  it("never plays the mock in a published build that lost its engine", async () => {
    await expect(chooseSim("auto", "/starforge.wasm", true, missing)).rejects.toBeInstanceOf(EngineMissing);
    await expect(chooseSim("wasm", "/starforge.wasm", true, missing)).rejects.toBeInstanceOf(EngineMissing);
  });

  it("still gives the mock when it is asked for by name", async () => {
    const { sim } = await chooseSim("mock", "/starforge.wasm", true, missing);
    expect(sim).toBeInstanceOf(MockSim);
  });

  it("uses the engine when it loads", async () => {
    const engine = new MockSim();
    const { sim, note } = await chooseSim("auto", "/starforge.wasm", true, () => Promise.resolve(engine));
    expect(sim).toBe(engine);
    expect(note).toBeNull();
  });
});
