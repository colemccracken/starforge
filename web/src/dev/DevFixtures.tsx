/**
 * The dev panel's lists (dev builds only, loaded when the panel opens): the
 * engine fixtures from web/fixtures/index.json under the headings the presets
 * had; the hosted ones (`hs-…`) are match tables the in-page host plays.
 * Choosing one starts the page again on it, so every fixture is a fresh game
 * that saves nowhere.
 */
import { useEffect, useState } from "preact/hooks";
import { fetchIndex, grouped, type FixtureInfo } from "./fixtures";

function open(name: string): void {
  const url = new URL(location.href);
  url.searchParams.set("state", name);
  url.searchParams.delete("host");
  location.assign(url);
}

export function DevFixtures({ current }: { current: string | null }) {
  const [index, setIndex] = useState<{ list: FixtureInfo[]; missing: boolean } | null>(null);
  useEffect(() => {
    let live = true;
    void fetchIndex().then((r) => {
      if (live) setIndex(r);
    });
    return () => {
      live = false;
    };
  }, []);
  return (
    <>
      {index === null ? <p class="dev__note">Reading web/fixtures…</p> : null}
      {index?.missing ? <p class="dev__note">No fixtures yet: run `make fixtures` at the repo root. The start screens below need none.</p> : null}
      {index
        ? grouped(index.list).map(({ group, items }) => (
            <div key={group}>
              <div class="dev__group label">{group}</div>
              <div class="dev__grid">
                {items.map((p) => (
                  <button key={p.name} class={`dev__btn${p.name === current ? " is-on" : ""}`} onClick={() => open(p.name)} title={p.note}>
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
          ))
        : null}
    </>
  );
}
