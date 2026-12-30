import { effect } from "@preact/signals";
import { useEffect, useRef } from "preact/hooks";
import type { Game } from "../game/game";
import { hitTest } from "./layout";
import { MapRenderer } from "./renderer";
import { stellarProfile } from "./stellar";
import type { Rect } from "./camera";
import { freeRect } from "../ui/layout";

const DRAG_THRESHOLD = 4;

/**
 * The full-bleed orrery, with pan, zoom, pinch, hover and select. The view is
 * the player's: selecting a world marks it and opens its card (with the
 * planet's portrait) but never moves or zooms the map (stage 10). The one
 * move a request makes ("Show X") brings an off-screen world into view at
 * the current zoom.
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

    // dev aid: ?focus=<bodyId> opens straight onto that world's card
    const focusParam = new URLSearchParams(location.search).get("focus");
    let devFocus = focusParam !== null && /^\d+$/.test(focusParam) ? Number(focusParam) : null;

    let lastSeed: string | undefined;
    let star = stellarProfile();
    let lastPhase = game.phase.peek();
    // Share the drawer's cached preview, including asynchronous hosted quotes.
    let fleetTicks: number | null = null;
    const stopPreview = effect(() => {
      const c = game.composer.value;
      fleetTicks = null;
      if (c?.kind !== "fleet" || c.origin === null || c.target === null || !game.frame.value || c.ships + c.troops === 0) return;
      const quote = game.previewCommand({ type: "send_fleet", origin: c.origin, target: c.target, ships: c.ships, troops: c.troops });
      if (quote.ok) fleetTicks = quote.preview.ticks ?? null;
    });
    const stopFrame = game.onFrame((now) => {
      if (game.techTree.peek() && game.rules.peek()) return;
      const f = game.frame.peek();
      if (!f) return;
      const phase = game.phase.peek();
      const seed = game.sim.system?.seed ?? String(f.seed);
      if (seed !== lastSeed) {
        lastSeed = seed;
        canvas.setAttribute("aria-label", game.sim.system ? `Map of ${game.sim.system.name}` : "System map");
        const kind = game.sim.parity?.star?.kind ?? game.hosted?.info.peek()?.star_kind;
        star = stellarProfile(game.sim.system?.spectral_class, kind);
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
      }
      r.render({
        frame: f,
        star,
        t: game.clock.peek(),
        now,
        selected: game.selected.peek(),
        hovered: game.hovered.peek(),
        reducedMotion: reduced,
        attract: phase === "start",
        announce: game.announcement.peek(),
        composer: game.composer.peek(),
        fleetTicks,
        holds: game.holds.peek(),
      });
    });

    const disposers = [
      stopPreview,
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
        r.showBody(req.id);
      }),
      effect(() => {
        if (game.recentreRequest.value > 0) r.recentre(true);
      }),
      effect(() => {
        const picking = game.composer.value?.picking ?? null;
        canvas.style.cursor = picking ? "crosshair" : "grab";
      }),
    ];

    // ----- zoom: the system zoom only (the planet's close look is in its card)
    const zoomGesture = (x: number, y: number, factor: number): void => {
      if (factor !== 1) r.cam.zoomAt(x, y, factor);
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
        canvas.style.cursor = picking ? (hit ? "pointer" : "crosshair") : hit ? "pointer" : "grab";
        return;
      }
      if (pointers.size === 2) {
        const others = [...pointers.entries()].filter(([k]) => k !== e.pointerId).map(([, v]) => v);
        const o = others[0]!;
        const d = Math.hypot(p.x - o.x, p.y - o.y);
        const midPrev = { x: (prev.x + o.x) / 2, y: (prev.y + o.y) / 2 };
        const mid = { x: (p.x + o.x) / 2, y: (p.y + o.y) / 2 };
        if (pinchDist > 0) zoomGesture(mid.x, mid.y, d / pinchDist);
        r.cam.pan(mid.x - midPrev.x, mid.y - midPrev.y);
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
          if (hit && game.pick(hit.body.id)) {
            // the composer took the click: one end of the fleet order
          } else if (hit) {
            game.select(hit.body.id);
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
      const p = local(e);
      const k = e.ctrlKey ? 0.01 : 0.0016; // trackpad pinch arrives as ctrl+wheel
      const delta = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      zoomGesture(p.x, p.y, Math.exp(-delta * k));
    };

    /** Zoom buttons and keys: about the focus. */
    const zoomStep = (factor: number) => {
      const f = r.cam.focus;
      zoomGesture(f.x, f.y, factor);
    };

    const typing = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
    };

    const onKey = (e: KeyboardEvent) => {
      if (game.phase.peek() !== "playing" || game.techTree.peek()) return;
      if (e.metaKey || e.ctrlKey || e.altKey || typing(e)) return;
      if (e.key === "+" || e.key === "=") zoomStep(1.25);
      else if (e.key === "-" || e.key === "_") zoomStep(0.8);
      else if (e.key === "c" || e.key === "C" || e.key === "Home") r.recentre(true);
    };

    canvas.addEventListener("pointerdown", onDown);
    canvas.addEventListener("pointermove", onMove);
    canvas.addEventListener("pointerup", onUp);
    canvas.addEventListener("pointercancel", onUp);
    canvas.addEventListener("pointerleave", onLeave);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    addEventListener("keydown", onKey);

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
      motion.removeEventListener("change", onMotion);
      canvas.removeEventListener("pointerdown", onDown);
      canvas.removeEventListener("pointermove", onMove);
      canvas.removeEventListener("pointerup", onUp);
      canvas.removeEventListener("pointercancel", onUp);
      canvas.removeEventListener("pointerleave", onLeave);
      canvas.removeEventListener("wheel", onWheel);
    };
  }, [game]);

  return (
    <>
      <canvas ref={ref} class="map" aria-label="System map" />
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
