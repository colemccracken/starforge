import { describe, expect, it } from "vitest";
import { niceScale } from "./CouplingGauge";

describe("coupling gauge scale", () => {
  it("leaves headroom above the largest value and lands on a round number", () => {
    expect(niceScale(40)).toBe(50);
    expect(niceScale(70)).toBe(80);
    expect(niceScale(80)).toBe(100);
    expect(niceScale(0)).toBe(40);
    expect(niceScale(9000)).toBe(11000);
  });
});
