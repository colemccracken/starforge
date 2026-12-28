import { describe, expect, it } from "vitest";
import { firstFrame } from "../test/engine";
import { fixtureFrame } from "../test/fixtures";
import { matchAlert } from "./alerts";
import { ascensions } from "./ascension";

describe("map alerts", () => {
  it("keeps the opening, fresh matches, launch windows and results clear", () => {
    expect(matchAlert(firstFrame("opening"))).toBeNull();
    for (const id of ["full-start", "sk-start", "sk-window", "tb-start", "sk-won-model"]) {
      expect(matchAlert(fixtureFrame(id)), id).toBeNull();
    }
  });

  it("never prompts for a missing material or throughput", () => {
    const f = fixtureFrame("full-start");
    f.income.rare = 0;
    f.compute.limiter = "energy";
    f.training_option!.owned_worlds = f.training_option!.required_worlds;
    f.training_option!.available_throughput = 0;
    expect(matchAlert(f)).toBeNull();
  });

  it("shows inbound fleets and raids without duplicating a fleet announcement", () => {
    const f = fixtureFrame("war-incoming");
    const fleet = f.transits.find((t) => t.owner === "rival" && t.kind === "fleet")!;
    expect(matchAlert(f)).toMatchObject({ body: fleet.destination, urgent: true });
    expect(matchAlert(f, { kind: "incoming", transit: fleet.id })).toBeNull();
    expect(matchAlert(fixtureFrame("sk-raid-inbound"))?.text).toContain("raid");
    fleet.kind = "survey";
    expect(matchAlert(f)).toBeNull();
  });

  it("reports interrupted training at the cut relay", () => {
    const f = fixtureFrame("sk-relay-cut");
    const cut = f.bodies.find((b) => b.owner === "you" && b.relay?.status === "cut")!;
    const alert = matchAlert(f);
    expect(alert).toMatchObject({ body: cut.id, urgent: true });
    expect(alert?.text).toContain("relay");
    expect(alert?.text).toContain("stalled");
  });

  it("keeps a link to active battles and both sides of a siege", () => {
    for (const id of ["war-battle-defend", "war-blockading", "war-holding", "war-besieged"]) {
      const f = fixtureFrame(id);
      const world = f.bodies.find((b) => b.contest)!;
      expect(matchAlert(f)?.body, id).toEqual(world.id);
    }
  });

  it("only repeats a rival training run when it would win, and leaves ascension to its own tracker", () => {
    expect(matchAlert(fixtureFrame("sk-rival-run"))).toBeNull();
    const f = fixtureFrame("sk-rival-known");
    expect(matchAlert(f)?.text).toContain("wins");
    expect(matchAlert(f, { kind: "training", player: f.rival!.id })).toBeNull();
    const full = fixtureFrame("full-rival-asc");
    expect(ascensions(full).some((a) => a.side === "rival")).toBe(true);
    expect(matchAlert(full)).toBeNull();
  });

  it("names the correct rival at a table even during another rival’s announcement", () => {
    const f = fixtureFrame("tb-start");
    const [first, second] = f.players.filter((p) => !p.you);
    const run = fixtureFrame("sk-rival-known").rival!.training!;
    f.match.winning_tier = run.target_tier;
    first!.training = second!.training = run;
    expect(matchAlert(f, { kind: "training", player: first!.id })?.text).toContain(second!.name);
  });
});
