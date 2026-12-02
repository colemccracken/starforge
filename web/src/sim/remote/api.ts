/**
 * The four endpoints of protocol v1 as typed calls, over an injectable fetch.
 * A refusal (HTTP 4xx with `{ok:false, code, message}`) is an answer, not an
 * error; only a failure to reach the server, a timeout or an answer that is
 * not the protocol's throws a HostUnreachable.
 */
import { isMatchInfo, type ControlRequest, type ControlResponse, type JoinRequest, type JoinResponse, type MatchInfo, type ProtocolError } from "./protocol";

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export class HostUnreachable extends Error {
  /** HTTP status when the server answered with something other than the protocol; 0 when it did not answer. */
  readonly status: number;
  constructor(message: string, status = 0) {
    super(message);
    this.name = "HostUnreachable";
    this.status = status;
  }
}

/**
 * The origin a typed address names: "127.0.0.1:7777", "localhost:7777/",
 * "http://192.168.1.20:7777/match" all give an http origin. Null when it is
 * not one (another scheme, no host).
 */
export function hostOrigin(input: string): string | null {
  const s = input.trim();
  if (!s) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `http://${s}`;
  try {
    const u = new URL(withScheme);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (!u.hostname) return null;
    return u.origin;
  } catch {
    return null;
  }
}

type Envelope<T> = ({ ok: true } & T) | ProtocolError;

export class HostApi {
  constructor(
    readonly origin: string,
    private readonly fetchFn: Fetch,
    private readonly timeoutMs = 5000,
  ) {}

  info(timeoutMs = this.timeoutMs): Promise<MatchInfo> {
    return this.send<MatchInfo>("GET", "/match/info", undefined, timeoutMs).then((body) => {
      if (!isMatchInfo(body)) throw new HostUnreachable("That address answers, but not as a Starforge match (protocol 1).");
      return body;
    });
  }

  join(req: JoinRequest): Promise<JoinResponse> {
    return this.send<JoinResponse>("POST", "/match/join", req).then((b) => checked(b));
  }

  control(req: ControlRequest): Promise<ControlResponse> {
    return this.send<ControlResponse>("POST", "/match/control", req).then((b) => checked(b));
  }

  /** One `sf_call` for this seat: the wasm envelope, plus `info` on a frame. */
  call<T extends object>(token: string, request: unknown): Promise<Envelope<T>> {
    return this.send<Envelope<T>>("POST", "/match/call", { token, request }).then((b) => checked(b));
  }

  private async send<T>(method: "GET" | "POST", path: string, body?: unknown, timeoutMs = this.timeoutMs): Promise<T> {
    const ctl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    let res: Response;
    try {
      res = await this.fetchFn(this.origin + path, {
        method,
        headers: body === undefined ? undefined : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
        cache: "no-store",
        signal: ctl?.signal,
      });
    } catch (err) {
      const aborted = err instanceof Error && err.name === "AbortError";
      throw new HostUnreachable(aborted ? "The host did not answer in time." : "The host cannot be reached.");
    } finally {
      if (timer) clearTimeout(timer);
    }
    let parsed: unknown;
    try {
      parsed = await res.json();
    } catch {
      throw new HostUnreachable(`The host answered ${res.status} without the protocol's JSON.`, res.status);
    }
    // a 4xx carries a refusal in the protocol's shape; a 5xx or anything else is the server failing
    if (!res.ok && (res.status >= 500 || !isRefusal(parsed))) throw new HostUnreachable(`The host answered ${res.status}.`, res.status);
    return parsed as T;
  }
}

function isRefusal(x: unknown): x is ProtocolError {
  return !!x && typeof x === "object" && (x as { ok?: unknown }).ok === false && typeof (x as { code?: unknown }).code === "string";
}

function checked<T>(b: T): T {
  if (!b || typeof b !== "object" || typeof (b as { ok?: unknown }).ok !== "boolean") throw new HostUnreachable("The host's answer was not the protocol's.");
  return b;
}

/**
 * Is the page itself served by a match server? One quick GET of
 * /match/info on `origin`: a version-1 answer says yes; anything else (the
 * Vite dev server's index.html, a 404, a timeout) says no, quietly.
 */
export async function probeHost(origin: string, fetchFn: Fetch, timeoutMs = 700): Promise<MatchInfo | null> {
  try {
    return await new HostApi(origin, fetchFn).info(timeoutMs);
  } catch {
    return null;
  }
}
