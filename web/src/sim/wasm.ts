import type {
  BattleForecastRequest,
  BattleForecastResponse,
  Command,
  CommandResponse,
  Frame,
  FrameResponse,
  GuideRules,
  LoadResponse,
  MapParity,
  MatchMode,
  NewGameResponse,
  Personality,
  PreviewResponse,
  Request,
  SaveResponse,
  RulesResponse,
  StepResponse,
  StrikeForecastRequest,
  StrikeForecastResponse,
  SystemIdentity,
} from "./contract";
import { LOCAL, SimError, type CommandResult, type PreviewResult, type SimCapabilities, type SimClient } from "./client";
import { normalizePreview } from "./normalize";

/** The exports documented in contract.ts. */
export interface StarforgeExports {
  memory: { readonly buffer: ArrayBuffer };
  sf_alloc(len: number): number;
  sf_free(ptr: number, len: number): void;
  sf_call(ptr: number, len: number): number;
  sf_last_len(): number;
}

const REQUIRED_EXPORTS = ["memory", "sf_alloc", "sf_free", "sf_call", "sf_last_len"] as const;

export function asStarforgeExports(exports: WebAssembly.Exports): StarforgeExports {
  for (const name of REQUIRED_EXPORTS) {
    if (!(name in exports)) throw new SimError("abi", `wasm module is missing export ${name}`);
  }
  return exports as unknown as StarforgeExports;
}

const WASM_MAGIC = [0x00, 0x61, 0x73, 0x6d];

export function looksLikeWasm(bytes: ArrayBuffer): boolean {
  if (bytes.byteLength < 8) return false;
  const head = new Uint8Array(bytes, 0, 4);
  return WASM_MAGIC.every((b, i) => head[i] === b);
}

/**
 * Speaks the contract's JSON-over-linear-memory ABI:
 * write the request into an sf_alloc buffer, sf_call, read sf_last_len bytes
 * at the returned pointer, then free both buffers.
 */
export class WasmSim implements SimClient {
  readonly kind = "wasm" as const;
  parity?: MapParity;
  system?: SystemIdentity;
  readonly capabilities: SimCapabilities = LOCAL;
  private readonly ex: StarforgeExports;
  private readonly enc = new TextEncoder();
  private readonly dec = new TextDecoder();

  constructor(exports: StarforgeExports) {
    this.ex = exports;
  }

  static async fromUrl(url: string): Promise<WasmSim> {
    const res = await fetch(url, { cache: "no-cache" });
    if (!res.ok) throw new SimError("fetch", `${url} returned ${res.status}`);
    const bytes = await res.arrayBuffer();
    if (!looksLikeWasm(bytes)) throw new SimError("fetch", `${url} is not a WebAssembly module`);
    const { instance } = await WebAssembly.instantiate(bytes, {});
    return new WasmSim(asStarforgeExports(instance.exports));
  }

  /** One raw request/response round trip. Public for tests and diagnostics. */
  call<T extends object>(request: Request): ({ ok: true } & T) | { ok: false; code: string; message: string } {
    const input = this.enc.encode(JSON.stringify(request));
    const inLen = input.byteLength;
    const inPtr = this.ex.sf_alloc(inLen);
    // Memory can grow during sf_alloc; always take a fresh view.
    new Uint8Array(this.ex.memory.buffer, inPtr, inLen).set(input);
    let outPtr = 0;
    let outLen = 0;
    try {
      outPtr = this.ex.sf_call(inPtr, inLen);
      outLen = this.ex.sf_last_len();
      // Re-read memory.buffer after the call: it may have grown.
      const view = new Uint8Array(this.ex.memory.buffer, outPtr, outLen);
      const text = this.dec.decode(view.slice());
      return JSON.parse(text) as ({ ok: true } & T) | { ok: false; code: string; message: string };
    } catch (err) {
      if (err instanceof SyntaxError) throw new SimError("abi", `response was not JSON: ${err.message}`);
      throw err;
    } finally {
      this.ex.sf_free(inPtr, inLen);
      if (outLen > 0 || outPtr !== 0) this.ex.sf_free(outPtr, outLen);
    }
  }

  private expect<T extends object>(request: Request): { ok: true } & T {
    const res = this.call<T>(request);
    if (!res.ok) throw new SimError(res.code, res.message);
    return res;
  }

  resolveSeed(input: string): SystemIdentity | null {
    const reply = this.call<{ system: SystemIdentity }>({ op: "resolve_seed", input });
    return reply.ok ? reply.system : null;
  }

  newGame(seed: number | string, mode?: MatchMode, rivals?: readonly Personality[]): void {
    const reply = this.start(seed, mode, rivals);
    this.parity = reply.parity;
    this.system = reply.system;
  }

  private start(seed: number | string, mode?: MatchMode, rivals?: readonly Personality[]): Extract<NewGameResponse, { ok: true }> {
    const base = mode ? { op: "new_game" as const, seed, mode } : { op: "new_game" as const, seed };
    const match = mode !== undefined && mode !== "opening";
    // An empty table is a solo game, and goes as an explicit `rivals: []`:
    // omitted, it would mean one rival. An engine from before solo games
    // refuses it (`invalid_rival`, or `invalid_request` from one older
    // still); it then plays its one rival, `match.players` says so, and the
    // game's solo probe keeps the start screen from offering an empty table.
    if (rivals && rivals.length === 0 && match) {
      const res = this.call<Extract<NewGameResponse, { ok: true }>>({ ...base, rivals: [] });
      if (res.ok) return res;
      if (res.code !== "invalid_request" && res.code !== "invalid_rival") throw new SimError(res.code, res.message);
      return this.expect(base);
    }
    const rival = rivals?.[0];
    if (!rival) return this.expect(base);
    // One opponent goes as the `rival` shorthand, exactly as before. More go
    // as `rivals`, which the engine refuses in the opening, so the opening
    // never gets the list. An engine that predates personalities or larger
    // tables refuses the extra field; it then plays its own rival, and
    // frame.players says who.
    const many = rivals.length > 1 && mode !== undefined && mode !== "opening";
    const res = this.call<Extract<NewGameResponse, { ok: true }>>(many ? { ...base, rivals: [...rivals] } : { ...base, rival });
    if (res.ok) return res;
    if (res.code !== "invalid_request") throw new SimError(res.code, res.message);
    return this.expect(base);
  }

  load(snapshot: string): void {
    const reply = this.expect<Extract<LoadResponse, { ok: true }>>({ op: "load", snapshot });
    this.parity = reply.parity;
    this.system = reply.system;
  }

  save(): string {
    return this.expect<Extract<SaveResponse, { ok: true }>>({ op: "save" }).snapshot;
  }

  step(ticks: number): number {
    return this.expect<Extract<StepResponse, { ok: true }>>({ op: "step", ticks: Math.max(1, Math.floor(ticks)) }).tick;
  }

  /** The rules of a mode, from the engine's own tables. Throws SimError when the engine refuses (an engine from before stage 13 does). */
  rules(mode: MatchMode): GuideRules {
    return this.expect<Extract<RulesResponse, { ok: true }>>({ op: "rules", mode }).rules;
  }

  /** How a fleet against a world would go. A refusal (an impossible fleet or bonus) is an answer, not an error. */
  forecastBattle(request: Omit<BattleForecastRequest, "op">): BattleForecastResponse {
    return this.call<Extract<BattleForecastResponse, { ok: true }>>({ op: "forecast_battle", ...request });
  }

  /** How a salvo against a world would go. A refusal is an answer, not an error. */
  forecastStrike(request: Omit<StrikeForecastRequest, "op">): StrikeForecastResponse {
    return this.call<Extract<StrikeForecastResponse, { ok: true }>>({ op: "forecast_strike", ...request });
  }

  frame(eventsFrom: number): Frame {
    return this.expect<Extract<FrameResponse, { ok: true }>>({ op: "frame", events_from: eventsFrom }).frame;
  }

  command(command: Command): CommandResult {
    const res = this.call<Extract<CommandResponse, { ok: true }>>({ op: "command", command });
    return res.ok ? { ok: true } : { ok: false, code: res.code, message: res.message };
  }

  preview(command: Command): PreviewResult {
    const res = this.call<Extract<PreviewResponse, { ok: true }>>({ op: "preview", command });
    return res.ok ? { ok: true, preview: normalizePreview(res.preview) } : { ok: false, code: res.code, message: res.message };
  }
}
