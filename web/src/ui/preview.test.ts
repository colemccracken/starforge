import { describe, expect, it, vi } from "vitest";
import { findAction } from "../lib/previewMath";
import { firstFrame, newGame } from "../test/engine";
import { currentPreview, enterPreview, leavePreview } from "./preview";

describe("shared action preview", () => {
  it("restores keyboard focus after a hover, and clears stale pointer events by identity", () => {
    const f = firstFrame("opening");
    const home = f.bodies.find(b => b.is_home)!;
    const dc = findAction(f, home.id, "datacenter")!;
    const energy = findAction(f, home.id, "energy_producer")!;
    enterPreview(dc, "focus");
    enterPreview(energy, "pointer");
    leavePreview(dc, "pointer");
    expect(currentPreview(f)?.change.energy).toBe(40);
    leavePreview(energy, "pointer");
    expect(currentPreview(f)?.change.capacity).toBe(40);
    leavePreview(dc, "focus");
    expect(currentPreview(f)).toBeNull();
  });

  it("reads a held action's new price and wait each frame and drops it in flight", () => {
    const game = newGame("opening");
    const f = game.frame();
    const body = f.bodies.find(b => b.survey)!;
    const survey = findAction(f, body.id, "survey")!;
    enterPreview(survey, "focus");
    const newer = structuredClone(f);
    newer.bodies.find(b => b.id === body.id)!.survey!.cost.common = 200;
    newer.stockpiles.common = 80;
    newer.income.common = 10;
    expect(currentPreview(newer)?.payment.wait).toBe(12);
    newer.stockpiles.common += 10;
    expect(currentPreview(newer)?.payment.wait).toBe(11);
    expect(game.sim.command({ type: "survey", target: body.id }).ok).toBe(true);
    expect(currentPreview(game.frame())).toBeNull();
    leavePreview(survey, "focus");
  });

  it("pins an individual research ID even when its track has other offers", async () => {
    const f = firstFrame("full");
    vi.stubGlobal("location", { search: "?preview=research:training_2_alt" });
    vi.resetModules();
    try {
      const { currentAction } = await import("./preview");
      expect(currentAction(f)).toMatchObject({ kind: "research", track: "training", option: { id: "training_2_alt" } });
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });

  it("pins a valid URL action ahead of hover and lets go when work starts", async () => {
    const game = newGame("opening");
    game.survey(4);
    const home = game.claim(4);
    const f = game.frame();
    vi.stubGlobal("location", { search: `?preview=${home.id}:datacenter` });
    vi.resetModules();
    try {
      const preview = await import("./preview");
      const energy = findAction(f, home.id, "energy_producer")!;
      preview.enterPreview(energy, "pointer");
      expect(preview.currentPreview(f)?.change.capacity).toBe(30);
      expect(game.sim.command({ type: "upgrade", body: home.id, infra: "datacenter" }).ok).toBe(true);
      expect(preview.currentPreview(game.frame())?.change.energy).toBe(60);
      preview.leavePreview(energy, "pointer");
      expect(preview.currentPreview(game.frame())).toBeNull();
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});
