import { effect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { Game } from "../game/game";
import { hitTest, nearest } from "./layout";
import { MapRenderer } from "./renderer";
import type { Rect } from "./camera";
import { freeRect } from "../ui/layout";

const DRAG_THRESHOLD = 4;
/** Wheel-in past the system zoom limit, as a zoom factor, before it enters the world under the cursor. */
const ENTER_OVERSCROLL = Math.log(1.35);
/** A gap in wheel events this long ends a gesture (trackpad inertia arrives as one long gesture). */
const GESTURE_GAP_MS = 220;

/**
 * The full-bleed orrery, with pan, zoom, pinch, hover and select, and the
 * world view above it: selecting a body flies the same camera in until the
 * body is a globe.
 */
export function MapView({ game }: { game: Game }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const globeRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useRef<HTMLCanvasElement>(null);
  const captionRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = ref.current!;
    const r = new MapRenderer(canvas, { globe: globeRef.current!, fx: fxRef.current!, caption: captionRef.current! });
    if (import.meta.env.DEV) (window as unknown as { starforgeMap: MapRenderer }).starforgeMap = r;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    let reduced = motion.matches;
    const onMotion = () => (reduced = motion.matches);
    motion.addEventListener("change", onMotion);

    const full = (): Rect => ({ x: 0, y: 0, w: innerWidth, h: innerHeight });
    const resize = () => r.resize(innerWidth, innerHeight, Math.min(2, devicePixelRatio || 1), freeRect.value ?? full());
    resize();
    addEventListener("resize", resize);

    // dev aid: ?focus=<bodyId> opens straight into that world
    const focusParam = new URLSearchParams(location.search).get("focus");
    let devFocus = focusParam !== null && /^\d+$/.test(focusParam) ? Number(focusParam) : null;

    let lastSeed = -1;
    let lastPhase = game.phase.peek();
    const stopFrame = game.onFrame((now) => {
      const f = game.frame.peek();
      if (!f) return;
      const phase = game.phase.peek();
      if (f.seed !== lastSeed) {
        lastSeed = f.seed;
        r.resetEffects();
      }
      if (phase !== lastPhase) {
        lastPhase = phase;
        r.resetEffects();
      }
      if (devFocus !== null && phase === "playing" && f.bodies.some((b) => b.id === devFocus)) {
        const id = devFocus;
        devFocus = null;
        game.select(id);
        r.enterWorld(id, true);
      }
      r.render({
        frame: f,
        t: game.clock.peek(),
        now,
        selected: game.selected.peek(),
        hovered: game.hovered.peek(),
        reducedMotion: reduced,
        attract: phase === "start",
        announce: game.announcement.peek(),
        composer: game.composer.peek(),
        holds: game.holds.peek(),
      });
    });

    const disposers = [
      effect(() => {
        void freeRect.value;
        resize();
      }),
      effect(() => {
        void game.phase.value;
        r.recentre(false);
      }),
      effect(() => {
        const req = game.focusRequest.value;
        if (!req) return;
        r.enterWorld(req.id);
      }),
      effect(() => {
        // the world view follows the selection: closing the world panel leaves it,
        // picking another body while in a world moves there
        const id = game.selected.value;
        const viewing = r.worldId;
        if (viewing === null) return;
        if (id === null) r.leaveWorld("home");
        else if (id !== viewing) r.enterWorld(id);
      }),
      effect(() => {
        if (game.recentreRequest.value > 0) r.recentre(true);
      }),
      effect(() => {
        // picking an end of a fleet order happens at system zoom, where every world is in reach
        const picking = game.composer.value?.picking ?? null;
        if (picking && r.worldId !== null) r.leaveWorld("home");
        canvas.style.cursor = picking ? "crosshair" : "grab";
      }),
    ];

    // ----- zoom: the system zoom, then past its limit into a world
    let overscroll = 0;
    let lastWheel = 0;
    let swallow = false;

    /** Zoom about a screen point. Returns true when it started a move into or out of a world. */
    const zoomGesture = (x: number, y: number, factor: number, enterId: () => number | null, threshold = ENTER_OVERSCROLL): boolean => {
      if (factor === 1) return false;
      const dir = factor > 1 ? "in" : "out";
      const flying = r.flying;
      if (flying) {
        // more of the same gesture rides along; zooming out of a fly-in turns it round
        if (flying === "in" && dir === "out") {
          r.leaveWorld("prior");
          return true;
        }
        return false;
      }
      if (r.worldId !== null) return r.worldZoomBy(factor);
      const before = r.cam.scale;
      r.cam.zoomAt(x, y, factor);
      if (dir === "out" || r.cam.scale > before * 1.0005) {
        overscroll = 0;
        return false;
      }
      overscroll += Math.log(factor);
      if (overscroll < threshold) return false;
      const id = enterId();
      if (id === null) return false;
      overscroll = 0;
      game.select(id);
      r.enterWorld(id);
      return true;
    };

    const bodyNear = (x: number, y: number) => () => {
      const hit = hitTest(r.placed, x, y) ?? nearest(r.placed, x, y, 90);
      return hit ? hit.body.id : null;
    };

    // ----- pointer: pan, pinch, click
    const pointers = new Map<number, { x: number; y: number }>();
    let downAt: { x: number; y: number } | null = null;
    let dragged = false;
    let pinchDist = 0;

    const local = (e: PointerEvent | WheelEvent | MouseEvent) => {
      const b = canvas.getBoundingClientRect();
      return { x: e.clientX - b.left, y: e.clientY - b.top };
    };

    const onDown = (e: PointerEvent) => {
      if (game.phase.peek() !== "playing") return;
      canvas.setPointerCapture(e.pointerId);
      const p = local(e);
      pointers.set(e.pointerId, p);
      if (pointers.size === 1) {
        downAt = p;
        dragged = false;
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()] as [{ x: number; y: number }, { x: number; y: number }];
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
        dragged = true;
        overscroll = 0;
      }
    };

    const onMove = (e: PointerEvent) => {
      const p = local(e);
      if (game.phase.peek() !== "playing") return;
      const prev = pointers.get(e.pointerId);
      if (!prev) {
        const hit = hitTest(r.placed, p.x, p.y);
        const id = hit ? hit.body.id : null;
        if (game.hovered.peek() !== id) game.hovered.value = id;
        const picking = !!game.composer.peek()?.picking;
        canvas.style.cursor = picking ? (hit ? "pointer" : "crosshair") : hit && hit.body.id !== r.worldId ? "pointer" : "grab";
        return;
      }
      if (pointers.size === 2) {
        const others = [...pointers.entries()].filter(([k]) => k !== e.pointerId).map(([, v]) => v);
        const o = others[0]!;
        const d = Math.hypot(p.x - o.x, p.y - o.y);
        const midPrev = { x: (prev.x + o.x) / 2, y: (prev.y + o.y) / 2 };
        const mid = { x: (p.x + o.x) / 2, y: (p.y + o.y) / 2 };
        if (pinchDist > 0) zoomGesture(mid.x, mid.y, d / pinchDist, bodyNear(mid.x, mid.y));
        if (!r.flying) r.cam.pan(mid.x - midPrev.x, mid.y - midPrev.y);
        pinchDist = d;
      } else {
        if (!dragged && downAt && Math.hypot(p.x - downAt.x, p.y - downAt.y) > DRAG_THRESHOLD) {
          dragged = true;
          canvas.style.cursor = "grabbing";
          // the player takes the camera: a move in progress stops where it is
          r.interrupt();
        }
        if (dragged) r.cam.pan(p.x - prev.x, p.y - prev.y);
      }
      pointers.set(e.pointerId, p);
    };

    const onUp = (e: PointerEvent) => {
      const had = pointers.delete(e.pointerId);
      if (!had) return;
      if (pointers.size === 0) {
        if (!dragged) {
          const p = local(e);
          const hit = hitTest(r.placed, p.x, p.y);
          const viewing = r.worldId;
          if (hit && game.pick(hit.body.id)) {
            // the composer took the click: one end of the fleet order
          } else if (hit) {
            if (hit.body.id !== viewing) {
              game.select(hit.body.id);
              r.enterWorld(hit.body.id);
            }
          } else if (viewing !== null) {
            // empty space around a world: back out to the system, keeping the selection
            r.leaveWorld("home");
          } else {
            game.select(null);
          }
        }
        downAt = null;
        canvas.style.cursor = game.composer.peek()?.picking ? "crosshair" : "grab";
      }
      if (pointers.size < 2) pinchDist = 0;
    };

    const onLeave = () => {
      if (pointers.size === 0 && game.hovered.peek() !== null) game.hovered.value = null;
    };

    const onWheel = (e: WheelEvent) => {
      if (game.phase.peek() !== "playing") return;
      e.preventDefault();
      const now = performance.now();
      if (now - lastWheel > GESTURE_GAP_MS) {
        swallow = false;
        overscroll = 0;
      }
      lastWheel = now;
      // the rest of a gesture that already started a move (trackpad inertia) does nothing
      if (swallow) return;
      const p = local(e);
      const k = e.ctrlKey ? 0.01 : 0.0016; // trackpad pinch arrives as ctrl+wheel
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      if (zoomGesture(p.x, p.y, Math.exp(-delta * k), bodyNear(p.x, p.y))) swallow = true;
    };

    const onDbl = (e: MouseEvent) => {
      const p = local(e);
      const hit = hitTest(r.placed, p.x, p.y);
      if (hit) game.focus(hit.body.id);
    };

    /** Zoom buttons and keys: about the focus, and past the limit into the selected world. */
    const zoomStep = (factor: number) => {
      const f = r.cam.focus;
      zoomGesture(f.x, f.y, factor, () => game.selected.peek(), 0);
      overscroll = 0;
    };

    const typing = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    };

    const onKey = (e: KeyboardEvent) => {
      if (game.phase.peek() !== "playing") return;
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e)) return;
      if (e.key === "+" || e.key === "=") zoomStep(1.25);
      else if (e.key === "-" || e.key === "_") zoomStep(0.8);
      else if (e.key === "c" || e.key === "C" || e.key === "Home") r.recentre(true);
    };

    // Escape backs out one layer at a time: world view first (keeping the
    // selection), then the selection itself (App's handler).
    const onEscape = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || game.phase.peek() !== "playing") return;
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e) || game.celebration.peek()) return;
      if (r.worldId === null) return;
      e.stopPropagation();
      r.leaveWorld("home");
    };

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    canvas.addEventListener("dblclick", onDbl);
    addEventListener("keydown", onKey);
    addEventListener("keydown", onEscape, { capture: true });

    mapControls.zoomIn = () => zoomStep(1.35);
    mapControls.zoomOut = () => zoomStep(1 / 1.35);

    return () => {
      stopFrame();
      disposers.forEach((d) => d());
      r.world?.dispose();
      mapControls.zoomIn = () => {};
      mapControls.zoomOut = () => {};
      removeEventListener("resize", resize);
      removeEventListener("keydown", onKey);
      removeEventListener("keydown", onEscape, { capture: true });
      motion.removeEventListener("change", onMotion);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("wheel", onWheel);
      canvas.removeEventListener("dblclick", onDbl);
    };
  }, [game]);

  return (
    <>
      <canvas ref={ref} class="map" aria-label="Map of the solar system" />
      <canvas ref={globeRef} class="world-layer world-layer--gl" aria-hidden="true" />
      <canvas ref={fxRef} class="world-layer world-layer--fx" aria-hidden="true" />
      <div ref={captionRef} class="world-caption" aria-live="polite" />
    </>
  );
}

/** Imperative hooks for the DOM zoom buttons. */
export const mapControls: { zoomIn: () => void; zoomOut: () => void } = {
  zoomIn: () => {},
  zoomOut: () => {},
};
