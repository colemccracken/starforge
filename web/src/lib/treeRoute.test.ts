import { describe, expect, it } from "vitest";
import { readTreeRoute, treeAddress } from "./treeRoute";

const url = (path: string) => new URL(path, "http://localhost:5174");

describe("technology tree addresses", () => {
  it("gives research a standalone path and leaves the game at the root", () => {
    expect(readTreeRoute(url("/"))).toBeNull();
    expect(readTreeRoute(url("/tech-tree"))).toEqual({ page: "research", pick: null });
    expect(readTreeRoute(url("/tech-tree/"))).toEqual({ page: "research", pick: null });
    expect(readTreeRoute(url("/tech-tree/unknown"))).toBeNull();
    expect(treeAddress(url("/"), { page: "research", pick: null })).toBe("/tech-tree");
  });

  it("keeps match parameters and clears only catalog parameters on return", () => {
    const game = "/?state=mind-choices&seed=42#home";
    const route = { page: "upgrades", pick: { id: "datacenter", level: 3 } } as const;
    const address = url(treeAddress(url(game), route, true));
    expect(readTreeRoute(address)).toEqual(route);
    expect(address.searchParams.get("layout")).toBe("cards");
    expect(treeAddress(address, null)).toBe(game);
    expect(treeAddress(address, { page: "research", pick: { id: "economy_2_alt" } }))
      .toBe("/tech-tree?state=mind-choices&seed=42&item=economy_2_alt#home");
  });

  it("recognizes legacy links and ignores invalid upgrade levels", () => {
    const old = url("/?tree=upgrades&layout=cards");
    expect(treeAddress(old, readTreeRoute(old), true)).toBe("/tech-tree?view=upgrades&layout=cards");
    expect(readTreeRoute(url("/?tree=research"))?.page).toBe("research");
    expect(readTreeRoute(url("/tech-tree?view=upgrades&item=datacenter&level=5"))?.pick).toEqual({ id: "datacenter" });
    expect(readTreeRoute(url("/?tree=unrelated"))).toBeNull();
  });
});
