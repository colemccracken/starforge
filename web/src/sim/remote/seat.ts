/**
 * Where a hosted seat is remembered, per server origin.
 *
 * The token lives in two places. Session storage is this tab's: a reload
 * re-attaches to the same seat without asking, and two tabs in one browser
 * stay two players (which is also how one person tests both seats). Local
 * storage keeps the seats taken on that origin in this browser, newest first,
 * so a tab closed by mistake can offer "Rejoin as Ada" without taking it by
 * itself: another tab may be that player already. The name is remembered
 * across origins, as a convenience. Every access is guarded: storage can be
 * absent or full, and nothing here is worth failing for.
 */

export interface SeatRecord {
  token: string;
  /** Player id, as in Frame.you. */
  seat: number;
  name: string;
  host: boolean;
}

/** The two storages, injectable for tests. */
export interface SeatStores {
  session: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
  local: Pick<Storage, "getItem" | "setItem" | "removeItem"> | null;
}

const KEY = "starforge.seat:";
const NAME_KEY = "starforge.name";

export function browserStores(): SeatStores {
  const pick = (k: "sessionStorage" | "localStorage") => {
    try {
      return typeof window !== "undefined" ? window[k] : null;
    } catch {
      return null;
    }
  };
  return { session: pick("sessionStorage"), local: pick("localStorage") };
}

/** The most seats one browser remembers per origin (a table has at most four). */
const KEEP = 4;

function record(o: unknown): SeatRecord | null {
  if (!o || typeof o !== "object") return null;
  const r = o as Partial<SeatRecord>;
  if (typeof r.token !== "string" || typeof r.seat !== "number" || typeof r.name !== "string") return null;
  return { token: r.token, seat: r.seat, name: r.name, host: !!r.host };
}

function parse(store: SeatStores["session"], key: string): unknown {
  try {
    const raw = store?.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

/** Local storage's list for an origin, newest first (an older page kept one record, not a list). */
function readList(store: SeatStores["local"], key: string): SeatRecord[] {
  const o = parse(store, key);
  const items = Array.isArray(o) ? o : [o];
  return items.map(record).filter((r): r is SeatRecord => r !== null);
}

function put(store: SeatStores["local"], key: string, value: unknown): void {
  try {
    store?.setItem(key, JSON.stringify(value));
  } catch {
    /* a convenience only */
  }
}

/** This tab's seat on `origin` (re-attach without asking), and the seats this browser took there, newest first (offer to rejoin). */
export function readSeat(stores: SeatStores, origin: string): { here: SeatRecord | null; remembered: SeatRecord[] } {
  return { here: record(parse(stores.session, KEY + origin)), remembered: readList(stores.local, KEY + origin) };
}

export function writeSeat(stores: SeatStores, origin: string, rec: SeatRecord): void {
  put(stores.session, KEY + origin, rec);
  const rest = readList(stores.local, KEY + origin).filter((r) => r.seat !== rec.seat && r.token !== rec.token);
  put(stores.local, KEY + origin, [rec, ...rest].slice(0, KEEP));
}

/** The server no longer knows this token (a restart), or none (forget them all): forget it everywhere. */
export function forgetSeat(stores: SeatStores, origin: string, token?: string): void {
  try {
    // only the record holding this token: another tab may have written a newer one
    if (!token || record(parse(stores.session, KEY + origin))?.token === token) stores.session?.removeItem(KEY + origin);
    const all = readList(stores.local, KEY + origin);
    const rest = token ? all.filter((r) => r.token !== token) : [];
    for (const r of all) if (!rest.includes(r)) stores.local?.removeItem(PEAK_KEY + r.token);
    if (rest.length) put(stores.local, KEY + origin, rest);
    else stores.local?.removeItem(KEY + origin);
  } catch {
    /* a convenience only */
  }
}

const PEAK_KEY = "starforge.peak:";

/**
 * The highest throughput a seat reached, as this browser saw it, by token:
 * frames carry no history, so a reload or a rejoin would otherwise start the
 * result card's peak again from now.
 */
export function readPeak(stores: SeatStores, token: string): number {
  try {
    const n = Number(stores.local?.getItem(PEAK_KEY + token) ?? 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

export function writePeak(stores: SeatStores, token: string, n: number): void {
  try {
    stores.local?.setItem(PEAK_KEY + token, String(n));
  } catch {
    /* a convenience only */
  }
}

export function readName(stores: SeatStores): string {
  try {
    return stores.local?.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

export function writeName(stores: SeatStores, name: string): void {
  try {
    stores.local?.setItem(NAME_KEY, name);
  } catch {
    /* a convenience only */
  }
}

/** A name as the server will keep it: trimmed, no control characters, at most 24 characters (the frame's limit). */
export function cleanName(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 24);
}

/** Storages that live in memory only: the hosted mock's presets, and tests. Seeded with a seat when given. */
export function memoryStores(origin?: string, seat?: SeatRecord | null): SeatStores {
  const make = () => {
    const m = new Map<string, string>();
    return {
      getItem: (k: string) => m.get(k) ?? null,
      setItem: (k: string, v: string) => void m.set(k, v),
      removeItem: (k: string) => void m.delete(k),
    };
  };
  const stores: SeatStores = { session: make(), local: make() };
  if (origin && seat) writeSeat(stores, origin, seat);
  return stores;
}
