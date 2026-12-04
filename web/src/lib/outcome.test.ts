import { describe, expect, it } from "vitest";
import type { Frame } from "../sim/contract";
import { firstFrame, idleUntil } from "../test/engine";
import { fixtureFrame } from "../test/fixtures";
import { resultCopy, soloResultCopy } from "./outcome";
import { isSolo, isTable } from "./players";
import { GLOSSARY, glossaryText, SOLO_GLOSSARY } from "./text";

/**
 * A decided skirmish. The two losses are real: a skirmish you do not play,
 * until the rival's run wins (a Standard rival) or its conquest does (an
 * Aggressor). The wins need the fixtures of those names.
 */
function decided(result: "sk-won-model" | "sk-lost-model" | "sk-won-conquest" | "sk-lost-conquest" | "solo-won" | "tb-won-sovereign"): Frame {
  if (result === "sk-lost-model" || result === "sk-lost-conquest") {
    return idleUntil("skirmish", [result === "sk-lost-model" ? "standard" : "aggressor"], (f) => !!f.match.outcome, result, 4000, 10);
  }
  return fixtureFrame(result);
}

describe("result copy", () => {
  it("maps each of the four results to its own card", () => {
    const cards = (["sk-won-model", "sk-lost-model", "sk-won-conquest", "sk-lost-conquest"] as const).map((p) => {
      const f = decided(p);
      return { f, c: resultCopy(f.match.outcome!, f) };
    });
    expect(cards.map(({ c }) => c.won)).toEqual([true, false, true, false]);
    expect(cards.map(({ c }) => c.kicker)).toEqual([
      "Match won · the model",
      "Match lost · the model",
      "Match won · conquest",
      "Match lost · conquest",
    ]);
    expect(new Set(cards.map(({ c }) => c.title)).size).toBe(4);
  });

  it("names the tiers and worlds from the frame", () => {
    const won = decided("sk-won-model");
    const c = resultCopy(won.match.outcome!, won);
    expect(c.title).toBe(`${won.model.tier_name}, first.`);
    expect(c.line).toContain(won.rival!.model.tier_name);

    const lost = decided("sk-lost-model");
    const l = resultCopy(lost.match.outcome!, lost);
    expect(l.title).toBe(`${lost.rival!.name} reached Strategic first.`);
    expect(l.line).toBe(`Yours stands at ${lost.model.tier_name}.`);

    const out = decided("sk-lost-conquest");
    expect(resultCopy(out.match.outcome!, out, out.events).title).toBe("You lost your last world.");
  });

  it("names a defeated opponent from the players list once it is no longer the frame's rival", () => {
    const f = decided("sk-won-conquest");
    expect(f.rival).toBeNull();
    const them = f.players!.find((p) => !p.you)!;
    const c = resultCopy(f.match.outcome!, f, f.events);
    expect(c.title).toBe(`${them.name} lost their last world.`);
    expect(c.line).toMatch(/last sovereign standing\.$/);
    for (const text of [c.kicker, c.title, c.line]) expect(text).not.toMatch(/capital|collapse|homeworld/i);
  });
});

describe("a game played alone", () => {
  it("is told apart from the opening, a duel, a table, and a table whose rivals have all fallen", () => {
    const alone = decided("solo-won");
    expect(isSolo(alone)).toBe(true);
    expect(isTable(alone)).toBe(false);
    expect(isSolo(decided("sk-won-model"))).toBe(false);
    expect(isSolo(decided("tb-won-sovereign"))).toBe(false);
    expect(isSolo(firstFrame("opening"))).toBe(false);
  });

  it("ends on the time it took and what it stood on, with no race and no rival", () => {
    const f = decided("solo-won");
    const c = soloResultCopy(f.match.outcome!, f);
    expect(c.won).toBe(true);
    expect(c.kicker).toBe("Won · the ascension, alone");
    expect(c.title).toBe(`${f.model.tier_name}.`);
    const worlds = f.match.outcome!.worlds[0]!.worlds;
    expect(c.line).toMatch(new RegExp(`^Alone with the star, your mind ascended in .+, on ${worlds} worlds\\.$`));
    for (const text of [c.kicker, c.title, c.line]) expect(text).not.toMatch(/rival|first|match/i);
  });

  it("explains its terms without rivals, captors or raids", () => {
    for (const k of Object.keys(SOLO_GLOSSARY) as Array<keyof typeof SOLO_GLOSSARY>) {
      expect(glossaryText(k, true)).not.toMatch(/rival|captor|captured|raid|taken/i);
      expect(glossaryText(k, false)).toBe(GLOSSARY[k].text);
    }
    expect(glossaryText("throughput", true)).toBe(GLOSSARY.throughput.text);
  });
});
