import { useEffect, useRef } from "preact/hooks";
import type { Game } from "../game/game";
import type { Frame } from "../sim/contract";
import { absolutePosition, indexBodies } from "../lib/orbit";
import { WorldView, type GlobeItem, type WorldInput } from "../world/WorldView";

/** The portrait's box, CSS px. The globe sits at under a third of it so orbiting platforms stay inside. */
export const PORTRAIT_SIZE = 104;
const RADIUS = PORTRAIT_SIZE * 0.3;
/**
 * How often the portrait redraws while nothing in the frame changes. Its
 * motion is slow at this size (a turn takes a minute and a half of sim time,
 * lights pulse over seconds, the grain changes seven times a second), so a
 * dozen draws a second look the same as sixty.
 */
const IDLE_MS = 1000 / 12;

interface Stage {
  root: HTMLDivElement;
  back: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  view: WorldView | null;
  dpr: number;
}

/**
 * One portrait for the whole session: its canvases and WebGL context are made
 * once and moved into whichever card is open. A card per selection would
 * open a new context each time, and browsers drop the oldest (the map's) past
 * about sixteen.
 */
let stage: Stage | null = null;

function makeStage(): Stage | null {
  const root = document.createElement("div");
  root.className = "portrait__stage";
  const layer = () => {
    const c = document.createElement("canvas");
    c.className = "portrait__layer";
    root.appendChild(c);
    return c;
  };
  const back = layer();
  const gl = layer();
  const fx = layer();
  const ctx = back.getContext("2d");
  if (!ctx) return null;
  let view: WorldView | null = null;
  try {
    view = new WorldView(gl, fx, document.createElement("span"), false);
  } catch (err) {
    console.warn("[starforge] portrait unavailable", err);
  }
  return { root, back, ctx, view, dpr: 0 };
}

/**
 * The world's own portrait at the head of its card (stage 10): the globe the
 * map used to fly in to (lights, platforms, sites, a remnant's marks), lit
 * from where the star really is and turning with sim time. Selecting keeps
 * the player's view of the map.
 */
export function Portrait({ game, bodyId }: { game: Game; bodyId: number }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    stage ??= makeStage();
    const s = stage;
    const el = host.current;
    if (!s || !el || !s.view) return;
    const view = s.view;
    el.appendChild(s.root);
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const size = (): boolean => {
      const d = Math.min(2, devicePixelRatio || 1);
      if (d === s.dpr) return false;
      s.dpr = d;
      view.resize(PORTRAIT_SIZE, PORTRAIT_SIZE, d);
      s.back.width = Math.round(PORTRAIT_SIZE * d);
      s.back.height = Math.round(PORTRAIT_SIZE * d);
      return true;
    };
    // what the last picture was drawn from: redraw on a new frame or size, else only as fast as it moves
    let drawnFrame: Frame | null = null;
    let drawnAt = -Infinity;
    let drawnT = Number.NaN;
    let index: Map<number, Frame["bodies"][number]> | null = null;
    let indexed: Frame | null = null;
    const draw = (now: number) => {
      const f = game.frame.peek();
      const body = f?.bodies.find((b) => b.id === bodyId);
      if (!f || !body) return;
      const resized = size();
      const t = game.clock.peek();
      const reduced = motion.matches;
      if (!resized && f === drawnFrame) {
        // reduced motion freezes the spin and the shimmer: only the light, moving with the orbit, changes
        if (reduced ? Math.abs(t - drawnT) < 0.5 : now - drawnAt < IDLE_MS) return;
      }
      drawnFrame = f;
      drawnAt = now;
      drawnT = t;
      if (indexed !== f) {
        index = indexBodies(f.bodies);
        indexed = f;
      }
      // the star's true direction from this world, so the lit side is the one facing it
      const at = absolutePosition(index!, bodyId, t);
      const d = Math.hypot(at.x, at.y) || 1;
      const c = PORTRAIT_SIZE / 2;
      const item: GlobeItem = {
        body,
        x: c,
        y: c,
        r: RADIUS,
        k: 1,
        star: { x: c - (at.x / d) * 1000, y: c - (at.y / d) * 1000 },
        scan: body.destroyed ? 0.12 : null,
        focus: false,
      };
      const input: WorldInput = { frame: f, items: [item], t, now, reduced };
      const prepared = view.prepare(input);
      const ctx = s.ctx;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, s.back.width, s.back.height);
      ctx.setTransform(s.dpr, 0, 0, s.dpr, 0, 0);
      view.drawBehind(ctx, prepared, input);
      view.render(prepared, input);
    };
    draw(performance.now());
    const stop = game.onFrame(draw);
    return () => {
      stop();
      s.root.remove();
    };
  }, [game, bodyId]);

  return <div ref={host} class="portrait" aria-hidden="true" style={{ width: `${PORTRAIT_SIZE}px`, height: `${PORTRAIT_SIZE}px` }} />;
}
