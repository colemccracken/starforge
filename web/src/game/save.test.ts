import { describe, expect, it } from "vitest";
import { localSaveStore, recordMode, saveKey, type SaveRecord } from "./save";

function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
}

const rec: SaveRecord = {
  v: 1,
  sim: "wasm",
  seed: 1,
  tick: 42,
  tierName: "Foundation",
  worlds: 1,
  finished: false,
  savedAt: 0,
  snapshot: "{}",
};

describe("save store", () => {
  it("keeps one slot per sim kind", () => {
    const s = memoryStorage();
    localSaveStore(s, saveKey("wasm")).write(rec);
    expect(localSaveStore(s, saveKey("remote")).read()).toBeNull();
    expect(localSaveStore(s, saveKey("wasm")).read()).toEqual(rec);
  });

  it("keeps the opening on its old key and gives the skirmish its own", () => {
    const s = memoryStorage();
    expect(saveKey("wasm")).toBe("starforge.save.v1.wasm");
    expect(saveKey("wasm", "opening")).toBe("starforge.save.v1.wasm");
    expect(saveKey("wasm", "skirmish")).toBe("starforge.save.v1.wasm.skirmish");
    const sk: SaveRecord = { ...rec, mode: "skirmish", tick: 900 };
    localSaveStore(s, saveKey("wasm", "skirmish")).write(sk);
    localSaveStore(s, saveKey("wasm")).write(rec);
    expect(localSaveStore(s, saveKey("wasm", "skirmish")).read()?.tick).toBe(900);
    expect(localSaveStore(s, saveKey("wasm")).read()?.tick).toBe(42);
    expect(recordMode(rec)).toBe("opening");
    expect(recordMode(sk)).toBe("skirmish");
  });

  it("refuses a record with an unknown mode", () => {
    const s = memoryStorage();
    s.setItem(saveKey("wasm"), JSON.stringify({ ...rec, mode: "campaign" }));
    expect(localSaveStore(s, saveKey("wasm")).read()).toBeNull();
  });

  it("writes, reads and clears", () => {
    const store = localSaveStore(memoryStorage());
    expect(store.read()).toBeNull();
    expect(store.write(rec)).toBe(true);
    expect(store.read()).toEqual(rec);
    store.clear();
    expect(store.read()).toBeNull();
  });

  it("ignores junk and survives storage that throws", () => {
    const s = memoryStorage();
    s.setItem("starforge.save.v1", "{nope");
    expect(localSaveStore(s).read()).toBeNull();
    s.setItem(saveKey("wasm"), "{nope");
    expect(localSaveStore(s, saveKey("wasm")).read()).toBeNull();
    expect(localSaveStore(s).read()).toBeNull();
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("full");
      },
      removeItem: () => {},
    };
    expect(localSaveStore(broken).read()).toBeNull();
    expect(localSaveStore(broken).write(rec)).toBe(false);
    expect(localSaveStore(null).read()).toBeNull();
  });
});
