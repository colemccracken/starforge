import { batch } from "@preact/signals";
import type { Game, TreePage, TreeRoute } from "../game/game";

const treePath = "/tech-tree";
const origins = new WeakMap<Game, HTMLElement>();

/** The game stays mounted but hidden until the catalog closes, including on browser Back. */
export function restoreTreeFocus(game: Game) {
  const origin = origins.get(game);
  origins.delete(game);
  if (origin?.isConnected && !game.celebration.peek()) origin.focus({ preventScroll: true });
}

export function readTreeRoute(url: URL): TreeRoute | null {
  const q = url.searchParams;
  const legacy = q.get("tree");
  const catalog = url.pathname === treePath || url.pathname === treePath + "/";
  if (!catalog && legacy !== "research" && legacy !== "upgrades") return null;
  const page = (catalog ? q.get("view") : legacy) === "upgrades" ? "upgrades" : "research";
  const id = q.get("item");
  const level = Number(q.get("level"));
  const numbered = page === "upgrades" && Number.isInteger(level) && level >= 1 && level <= 4;
  return { page, pick: id ? (numbered ? { id, level } : { id }) : null };
}

/** Keep the match address (host, seed, development fixture) intact across visits. */
export function treeAddress(from: URL, route: TreeRoute | null, cards = false): string {
  const url = new URL(from);
  url.pathname = route ? treePath : "/";
  const q = url.searchParams;
  for (const key of ["tree", "view", "layout", "item", "level"]) q.delete(key);
  if (route?.page === "upgrades") q.set("view", "upgrades");
  if (route && cards) q.set("layout", "cards");
  if (route?.pick) {
    q.set("item", route.pick.id);
    if (route.pick.level !== undefined) q.set("level", String(route.pick.level));
  }
  return url.pathname + url.search + url.hash;
}

export function bindTreeNavigation(game: Game) {
  const read = () => {
    const url = new URL(location.href);
    const route = readTreeRoute(url);
    const cards = url.searchParams.get("layout") === "cards";
    if (route) history.replaceState(history.state, "", treeAddress(url, route, cards));
    batch(() => {
      if (route) game.techCards.value = cards;
      game.techTree.value = route;
    });
  };
  read();
  addEventListener("popstate", read);
}

// Only entering the catalog adds a history entry. Browsing projects updates
// the shareable address without putting every selection in the Back stack.
export function openTree(game: Game, page: TreePage, id?: string, origin: EventTarget | null = document.activeElement) {
  const route = { page, pick: id ? { id } : null };
  if (origin instanceof HTMLElement) origins.set(game, origin);
  history.pushState({ fromGame: true }, "", treeAddress(new URL(location.href), route, game.techCards.peek()));
  game.techTree.value = route;
}

export function updateTree(game: Game, route: TreeRoute, cards = game.techCards.peek()) {
  history.replaceState(history.state, "", treeAddress(new URL(location.href), route, cards));
  batch(() => {
    game.techCards.value = cards;
    game.techTree.value = route;
  });
}

export function leaveTree(game: Game, restoreFocus = true) {
  if (!restoreFocus) origins.delete(game);
  if (history.state?.fromGame) history.back();
  else history.replaceState(null, "", treeAddress(new URL(location.href), null));
  game.techTree.value = null;
}

/** Native links still support copying, middle-click and opening a new tab. */
export function treeLink(game: Game, page: TreePage | null, id?: string) {
  const route = page ? { page, pick: id ? { id } : null } : null;
  return {
    href: treeAddress(new URL(location.href), route, game.techCards.value),
    "data-tip": page && !id ? "Browse research, upgrades and prerequisites" + (game.phase.value === "playing" ? " (T)" : "") : undefined,
    onClick(e: MouseEvent) {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.defaultPrevented) return;
      e.preventDefault();
      if (page) openTree(game, page, id, e.currentTarget);
      else leaveTree(game);
    },
  };
}
