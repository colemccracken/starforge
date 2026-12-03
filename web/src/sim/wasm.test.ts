/**
 * The ABI wrapper against a tiny hand-made stub of the module's exports. The
 * stub keeps a bump allocator over an ArrayBuffer it can "grow" (replace),
 * exactly the situation the contract warns about.
 */
import { describe, expect, it } from "vitest";
import type { Request } from "./contract";
import { SimError } from "./client";
import { WasmSim, asStarforgeExports, looksLikeWasm, type StarforgeExports } from "./wasm";

class StubModule implements StarforgeExports {
  private buf = new ArrayBuffer(256);
  private next = 8;
  private lastLen = 0;
  readonly allocs = new Map<number, number>();
  readonly freed: Array<[number, number]> = [];
  readonly requests: Request[] = [];
  growOnCall = false;
  raw: string | null = null;
  respond: (req: Request) => unknown = () => ({ ok: true });

  get memory() {
    return { buffer: this.buf };
  }

  private grow(min: number) {
    const bigger = new ArrayBuffer(Math.max(this.buf.byteLength * 2, min));
    new Uint8Array(bigger).set(new Uint8Array(this.buf));
    this.buf = bigger; // old views are now stale, as with WebAssembly.Memory.grow
  }

  sf_alloc(len: number): number {
    if (this.next + len > this.buf.byteLength) this.grow(this.next + len + 64);
    const p = this.next;
    this.next += len;
    this.allocs.set(p, len);
    return p;
  }

  sf_free(ptr: number, len: number): void {
    this.freed.push([ptr, len]);
    this.allocs.delete(ptr);
  }

  sf_call(ptr: number, len: number): number {
    const text = new TextDecoder().decode(new Uint8Array(this.buf, ptr, len));
    const req = JSON.parse(text) as Request;
    this.requests.push(req);
    if (this.growOnCall) this.grow(this.buf.byteLength * 4);
    const out = new TextEncoder().encode(this.raw ?? JSON.stringify(this.respond(req)));
    const p = this.sf_alloc(out.byteLength);
    new Uint8Array(this.buf, p, out.byteLength).set(out);
    this.lastLen = out.byteLength;
    return p;
  }

  sf_last_len(): number {
    return this.lastLen;
  }
}

describe("WasmSim ABI", () => {
  it("writes the request as JSON, reads the response, and frees both buffers", () => {
    const m = new StubModule();
    m.respond = () => ({ ok: true, tick: 7 });
    const sim = new WasmSim(m);
    expect(sim.step(3)).toBe(7);
    expect(m.requests).toEqual([{ op: "step", ticks: 3 }]);
    expect(m.allocs.size).toBe(0);
    expect(m.freed).toHaveLength(2);
  });

  it("re-reads memory after the call when the module grows its memory", () => {
    const m = new StubModule();
    m.growOnCall = true;
    const big = "x".repeat(5000);
    m.respond = () => ({ ok: true, snapshot: big });
    const sim = new WasmSim(m);
    expect(sim.save()).toBe(big);
  });

  it("speaks every op in the contract", () => {
    const m = new StubModule();
    const frame = { tick: 1, events: [], next_event_index: 0 };
    m.respond = (req) => {
      switch (req.op) {
        case "save":
          return { ok: true, snapshot: "s" };
        case "step":
          return { ok: true, tick: 1 };
        case "frame":
          return { ok: true, frame };
        default:
          return { ok: true };
      }
    };
    const sim = new WasmSim(m);
    sim.newGame(42);
    sim.newGame(43, "skirmish");
    sim.load("snap");
    sim.save();
    sim.step(1);
    expect(sim.frame(5)).toEqual(frame);
    expect(sim.command({ type: "upgrade", body: 0, infra: "datacenter" })).toEqual({ ok: true });
    expect(m.requests).toEqual([
      { op: "new_game", seed: 42 },
      { op: "new_game", seed: 43, mode: "skirmish" },
      { op: "load", snapshot: "snap" },
      { op: "save" },
      { op: "step", ticks: 1 },
      { op: "frame", events_from: 5 },
      { op: "command", command: { type: "upgrade", body: 0, infra: "datacenter" } },
    ]);
  });

  it("sends an empty table as an explicit empty list, never as an omitted one (which means one rival)", () => {
    const m = new StubModule();
    const sim = new WasmSim(m);
    sim.newGame(7, "full", []);
    sim.newGame(8, "skirmish", []);
    sim.newGame(9, "full", ["easy"]);
    sim.newGame(10, "full", ["easy", "aggressor"]);
    // the opening fixture is solo already and refuses the list
    sim.newGame(11, "opening", []);
    expect(m.requests).toEqual([
      { op: "new_game", seed: 7, mode: "full", rivals: [] },
      { op: "new_game", seed: 8, mode: "skirmish", rivals: [] },
      { op: "new_game", seed: 9, mode: "full", rival: "easy" },
      { op: "new_game", seed: 10, mode: "full", rivals: ["easy", "aggressor"] },
      { op: "new_game", seed: 11, mode: "opening" },
    ]);
  });

  it("falls back to the one-rival game when an older engine refuses the empty table", () => {
    const m = new StubModule();
    m.respond = (req) =>
      req.op === "new_game" && "rivals" in req ? { ok: false, code: "invalid_request", message: "rivals must name one to three opponents" } : { ok: true };
    const sim = new WasmSim(m);
    sim.newGame(7, "full", []);
    expect(m.requests).toEqual([
      { op: "new_game", seed: 7, mode: "full", rivals: [] },
      { op: "new_game", seed: 7, mode: "full" },
    ]);
    // the stage-8 module's own refusal of an empty list
    m.requests.length = 0;
    m.respond = (req) =>
      req.op === "new_game" && "rivals" in req ? { ok: false, code: "invalid_rival", message: "rivals must name one to three opponents" } : { ok: true };
    sim.newGame(8, "skirmish", []);
    expect(m.requests).toEqual([
      { op: "new_game", seed: 8, mode: "skirmish", rivals: [] },
      { op: "new_game", seed: 8, mode: "skirmish" },
    ]);
    m.respond = () => ({ ok: false, code: "engine_panic", message: "boom" });
    expect(() => sim.newGame(8, "full", [])).toThrow(SimError);
  });

  it("throws SimError on a failed call, but returns failed commands as data", () => {
    const m = new StubModule();
    m.respond = () => ({ ok: false, code: "not_available", message: "Not enough volatiles." });
    const sim = new WasmSim(m);
    expect(() => sim.step(1)).toThrow(SimError);
    expect(sim.command({ type: "start_training" })).toEqual({ ok: false, code: "not_available", message: "Not enough volatiles." });
  });

  it("rejects responses that are not JSON", () => {
    const m = new StubModule();
    m.raw = "panicked at src/lib.rs";
    const sim = new WasmSim(m);
    expect(() => sim.save()).toThrow(SimError);
    expect(m.allocs.size).toBe(0);
  });

  it("checks exports and magic bytes", () => {
    expect(() => asStarforgeExports({} as WebAssembly.Exports)).toThrow(SimError);
    const good = new Uint8Array([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0]).buffer;
    expect(looksLikeWasm(good)).toBe(true);
    expect(looksLikeWasm(new TextEncoder().encode("<!doctype html>").buffer as ArrayBuffer)).toBe(false);
  });
});
