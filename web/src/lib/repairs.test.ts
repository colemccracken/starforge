import { describe, expect, it } from "vitest";
import { isHomeworld } from "../game/game";
import { fixtureFrame, fixtureGame } from "../test/fixtures";
import { repairs } from "./repairs";

describe("repair alerts", () => {
  it("points at the damaged installation until its repair starts", () => {
    const game = fixtureGame("damaged"); // fixture: damaged
    const items = repairs(game.frame());
    expect(items).toHaveLength(2);
    const { body, infra } = items[0]!;
    expect([body.id, infra.kind, infra.condition]).toEqual([1, "datacenter", "degraded"]);
    const repairing = game.order({ type: "repair", body: body.id, infra: infra.kind });
    expect(repairs(repairing).map(i => i.body.id)).toEqual([4]);
    expect(repairs(game.order({ type: "repair", body: 4, infra: "datacenter" }))).toEqual([]);
  });

  it("lists offline buildings first and ignores damage outside your empire", () => {
    const stalled = fixtureFrame("stalled"); // fixture: stalled
    const crippled = fixtureFrame("esc-crippled"); // fixture: esc-crippled
    const items = repairs({ bodies: [...stalled.bodies, ...crippled.bodies] });
    expect(items[0]!.infra.condition).toBe("offline");
    expect(items.at(-1)!.infra.condition).toBe("degraded");
    expect(repairs({ bodies: [{ ...items[0]!.body, intel: "surveyed" }] })).toEqual([]);
  });
});

it("flags a threat to the homeworld while a second colony is still standing", () => {
  const f = fixtureFrame("stalled"); // fixture: stalled
  const owned = f.bodies.filter((b) => b.owner === "you");
  expect(owned.length).toBeGreaterThan(1);
  expect(owned.filter((b) => isHomeworld(f, b.id)).map((b) => b.id)).toEqual([1]);
});
