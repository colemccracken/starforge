import { expect, it } from "vitest";
import { stellarProfile } from "./stellar";

it("varies stellar colour by family and size by spectral subclass", () => {
  const families = ["F", "G", "K", "M"];
  expect(new Set(families.map((letter) => stellarProfile(letter + "0").glow)).size).toBe(4);
  const sizes = families.flatMap((letter) =>
    Array.from({ length: 10 }, (_, n) => stellarProfile(letter + n).scale));
  expect(sizes.every((s, i) => s > 0 && (i === 0 || s < sizes[i - 1]!))).toBe(true);
});
