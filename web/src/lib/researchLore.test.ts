import { describe, expect, it } from "vitest";
import { engine } from "../test/engine";
import { researchIcons } from "../ui/ResearchIcon";
import { researchLore } from "./researchLore";

describe("Research descriptions", () => {
  it("covers each project in the playable catalogs without stale entries", () => {
    const sim = engine();
    const ids = new Set<string>();
    for (const mode of ["full", "skirmish", "opening"] as const) {
      for (const project of sim.rules(mode).unlocks) {
        if (project.kind === "research") ids.add(project.id);
      }
    }
    expect(Object.keys(researchLore).sort()).toEqual([...ids].sort());
    expect(Object.keys(researchIcons).sort()).toEqual([...ids].sort());
    const entries = Object.values(researchLore);
    expect(new Set(entries).size).toBe(ids.size);
    for (const id of ids) expect(researchLore[id]?.trim(), id).toBeTruthy();
  });
});
