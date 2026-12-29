/**
 * The conquest guide (public/conquest-guide.html) is a static page that reads
 * every number from the engine's `rules`. Its own words are prose keyed by the
 * engine's unlock ids, in a <script type="application/json" id="guide-prose">.
 * This keeps the two in step: the guide names no id the engine lacks, and the
 * engine has no unlock the guide has no words for.
 *
 * The comparison is against `full` rules. The guide is the full game's manual
 * and asks the engine for `full` only, and full is the superset of the other
 * modes; the last test checks that, so a mode that gains an unlock of its own
 * shows up here rather than going missing from the guide.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { engine } from "./test/engine";

type Mode = "opening" | "skirmish" | "full";
interface Unlock {
  id: string;
  tier: number;
  requires: string[];
  kind: string;
}
interface Rules {
  mode: Mode;
  unlocks: Unlock[];
}
type RulesReply = { ok: true; rules: Rules } | { ok: false; code: string; message: string };
type Prose = Record<string, Record<string, string>>;

const page = readFileSync(new URL("../public/conquest-guide.html", import.meta.url), "utf8");

function rules(mode: Mode): Rules {
  // the raw request: no typed rules() method, so this test does not lean on one
  const reply = engine().call({ op: "rules", mode } as never) as unknown as RulesReply;
  if (!reply.ok) throw new Error(`the engine refused rules for ${mode}: ${reply.code}: ${reply.message}`);
  return reply.rules;
}

function guideProse(full: Rules): Prose {
  const m = /<script type="application\/json" id="guide-prose">([\s\S]*?)<\/script>/.exec(page);
  if (!m) throw new Error('conquest-guide.html has no <script type="application/json" id="guide-prose">');
  const prose = JSON.parse(m[1] ?? "") as Prose;
  const template = /<script type="application\/json" id="research-prose">([\s\S]*?)<\/script>/.exec(page);
  const project = JSON.parse(template?.[1] ?? "") as Record<string, string>;
  for (const u of full.unlocks) if (u.kind === "research") prose[u.id] = project;
  return prose;
}

/** The page's markup without its scripts, styles and comments: where its prose slots live. */
const markup = page.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, "").replace(/<!--[\s\S]*?-->/g, "");

/** Every {slot} in a text: `{r.battle.hold_ticks|s}` gives `r.battle.hold_ticks`. */
const SLOT = /\{([a-z]+(?:\.\w+)+)(?:\|[a-z]+(?::[^|{}]+)?)*\}/g;
const slots = (text: string): string[] => [...text.matchAll(SLOT)].map((m) => m[1] ?? "");

/** A slot's value, as the page looks it up: r.unlocks.<id> picks an unlock by id. */
function look(path: string, full: Rules, unlock: Unlock | undefined): unknown {
  const keys = path.split(".");
  const head = keys.shift();
  let x: unknown = head === "r" ? full : head === "u" ? unlock : undefined;
  if (head === "r" && keys[0] === "unlocks" && keys[1] !== undefined && !/^\d+$/.test(keys[1])) {
    const id = keys[1];
    keys.splice(0, 2);
    x = full.unlocks.find((u) => u.id === id);
  }
  for (const k of keys) x = x !== null && typeof x === "object" ? (x as Record<string, unknown>)[k] : undefined;
  return x;
}

/** Every id the guide names: its prose entries, the ids it lists in markup, and the unlocks its slots read. */
function namedIds(prose: Prose): Set<string> {
  const named = new Set(Object.keys(prose));
  for (const m of markup.matchAll(/data-ids="([^"]*)"/g)) for (const id of (m[1] ?? "").split(/\s+/)) if (id) named.add(id);
  const texts = [markup, ...Object.values(prose).flatMap((entry) => Object.values(entry))];
  for (const path of texts.flatMap(slots)) {
    const m = /^r\.unlocks\.([a-z]\w*)/.exec(path);
    if (m?.[1]) named.add(m[1]);
  }
  return named;
}

describe("conquest guide", () => {
  const full = rules("full");
  const ids = new Set(full.unlocks.map((u) => u.id));
  const prose = guideProse(full);

  it("names only unlocks the engine has", () => {
    const unknown = [...namedIds(prose)].filter((id) => !ids.has(id));
    expect(unknown, "ids in conquest-guide.html that rules.unlocks (full) does not have").toEqual([]);
  });

  it("has prose for every unlock the engine has", () => {
    const missing = [...ids].filter((id) => !prose[id]?.name || !prose[id]?.does);
    expect(missing, "unlocks in rules.unlocks (full) with no name and does in the guide's prose").toEqual([]);
  });

  it("names each project separately and quotes its own gain", () => {
    const projects = full.unlocks.filter(u => u.kind === "research");
    expect(new Set(projects.map(u => u.id)).size).toBe(61);
    for (const u of projects) {
      expect(slots(prose[u.id]!.name!), u.id).toEqual(["u.name"]);
      expect(slots(prose[u.id]!.does!), u.id).toEqual(["u.gain"]);
      expect(look("u.gain", full, u), u.id).toBeTruthy();
      expect(u).not.toHaveProperty("alternative");
    }
    for (const track of ["economy", "training", "inference", "defense", "military"]) {
      for (const tier of [2, 3, 4]) {
        expect(projects.filter(u => u.tier === tier && look("u.track", full, u) === track)).toHaveLength(4);
      }
    }
  });

  it("reads every number it names from the rules", () => {
    const byId = new Map(full.unlocks.map((u) => [u.id, u]));
    const dangling: string[] = [];
    const check = (text: string, where: string, unlock?: Unlock) => {
      for (const path of slots(text)) {
        if (path.startsWith("v.")) continue; // worked out by the page from forecasts
        const x = look(path, full, unlock);
        if (x === undefined || x === null) dangling.push(`${where}: {${path}}`);
      }
    };
    check(markup, "page");
    for (const [id, entry] of Object.entries(prose)) for (const [field, text] of Object.entries(entry)) check(text, `${id}.${field}`, byId.get(id));
    expect(dangling, "slots that read nothing from rules (full)").toEqual([]);
  });

  it("compares against full, which has every unlock of the other modes", () => {
    for (const mode of ["skirmish", "opening"] as const) {
      const only = rules(mode).unlocks.map((u) => u.id).filter((id) => !ids.has(id));
      expect(only, `unlocks in ${mode} that full does not have`).toEqual([]);
    }
  });
});
