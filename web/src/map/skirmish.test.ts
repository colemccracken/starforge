import { describe, expect, it } from "vitest";
import type { Frame, Transit } from "../sim/contract";
import { incoming } from "../lib/war";
import { idleUntil } from "../test/engine";
import type { Palette } from "./palette";
import { covered, transitLook } from "./skirmish";

const pal = { alert: "#ef675c", ivory1: "#eee7d6" } as Palette;
const owners = { you: "#e8d7a8", rival: "#18a0b8", slots: ["#e8d7a8", "#18a0b8", "#a866e8", "#a5cf45"] as const };

/** A real rival attack in sight of your homeworld (an Aggressor's, in a skirmish you do not play), its craft taken as a raid. */
function raidFrame(): { f: Frame; raid: Transit } {
  const f = idleUntil("skirmish", ["aggressor"], (x) => incoming(x).length > 0, "a rival attack in sight", 4000, 10);
  const fleet = f.transits.find((t) => t.owner === "rival" && t.kind === "fleet")!;
  return { f, raid: { ...fleet, kind: "raid" } };
}

describe("how a craft looks on the map", () => {
  it("marks a rival raid on your world as a threat, in the rival's colour with an alert tag", () => {
    const { f, raid } = raidFrame();
    const look = transitLook(raid, f, pal, owners, f.tick);
    expect(look.threat).toBe(true);
    expect(look.theirs).toBe(true);
    expect(look.col).toBe(owners.rival);
    expect(look.tag).toBe(pal.alert);
    expect(look.label.startsWith("RIVAL RAID")).toBe(true);
  });

  it("watches a rival probe or colony package without alarm", () => {
    const { f, raid } = raidFrame();
    for (const kind of ["survey", "claim", "pacify"] as const) {
      const look = transitLook({ ...raid, kind }, f, pal, owners, f.tick);
      expect(look.threat, kind).toBe(false);
      expect(look.tag, kind).toBe(owners.rival);
    }
  });

  it("is no threat when the rival strikes a world that is not yours", () => {
    const { f, raid } = raidFrame();
    const theirs = f.bodies.find((b) => b.owner !== "you")!;
    expect(transitLook({ ...raid, destination: theirs.id }, f, pal, owners, f.tick).threat).toBe(false);
  });

  it("draws your own hostile craft in the hostile red, and peaceful ones in yours", () => {
    const { f, raid } = raidFrame();
    const mine = (kind: Transit["kind"]) => transitLook({ ...raid, owner: "you", kind }, f, pal, owners, f.tick);
    expect(mine("raid").col).toBe(pal.alert);
    expect(mine("assault").col).toBe(pal.alert);
    expect(mine("assault").threat).toBe(false);
    expect(mine("claim").col).toBe(owners.you);
    expect(mine("survey").col).toBe(pal.ivory1);
    expect(mine("survey").label.startsWith("PROBE")).toBe(true);
  });

  it("counts down from the frame's tick", () => {
    const { f, raid } = raidFrame();
    expect(transitLook(raid, f, pal, owners, raid.arrive_tick - 24).label).toBe("RIVAL RAID  24s");
    expect(transitLook(raid, f, pal, owners, raid.arrive_tick + 5).label).toBe("RIVAL RAID  0s");
  });
});

describe("sensor coverage", () => {
  it("treats a point as covered inside any circle but the one excepted", () => {
    const circles = [
      { c: { x: 0, y: 0 }, r: 100 },
      { c: { x: 150, y: 0 }, r: 100 },
    ];
    expect(covered(circles, { x: 75, y: 0 })).toBe(true);
    expect(covered(circles, { x: 75, y: 0 }, 0)).toBe(true);
    expect(covered(circles, { x: -60, y: 0 }, 0)).toBe(false);
    expect(covered(circles, { x: 400, y: 0 })).toBe(false);
  });
});
