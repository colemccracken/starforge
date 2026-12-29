import { describe, expect, it } from "vitest";
import { firstFrame } from "../test/engine";
import { mindAwake } from "./allocation";

const start = () => firstFrame("full", { rivals: ["standard"] });

describe("research and agent drawer availability", () => {
  it("opens for Economy at Foundation even while materials are short", () => {
    const f = start();
    expect(f.agents.length).toBeGreaterThan(0);
    for (const a of f.agents) a.deploy = { enabled: false, reason: "Reach Analytical to deploy agents." };
    for (const t of f.research?.tracks ?? []) for (const option of t.options) option.enabled = false;
    if (f.research) {
      f.research.active = null;
      f.research.projects = [];
    }
    expect(f.research!.tracks.filter(t => t.min_level === 1).map(t => t.kind)).toEqual(["economy"]);
    expect(mindAwake(f)).toBe(true);
  });

  it("stays open past the first tier even when nothing is affordable, and never opens where the rules have no mind", () => {
    const f = start();
    for (const a of f.agents) a.deploy = { enabled: false, reason: "Not enough rare materials" };
    for (const t of f.research?.tracks ?? []) for (const option of t.options) option.enabled = false;
    f.model = { ...f.model, tier: 2 };
    expect(mindAwake(f)).toBe(true);
    expect(mindAwake(firstFrame("opening"))).toBe(false);
  });
});
