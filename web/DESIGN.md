# Starforge design language: "Orrery"

An astronomer's instrument crossed with an industrial control room. The
screen is a brass-and-ink orrery you operate, not a neon arcade HUD. Every
value in this document is a token in `src/styles/tokens.css`; the map canvas
reads the same tokens at startup (`src/map/palette.ts`). Never hard-code a
colour, size or duration in a component. If you need a new one, add a token
and a line here.

## Principles

1. **Calm by default, loud on purpose.** Almost everything is ivory hairline
   on ink. Saturated colour, glow and motion are kept for the few moments
   that matter: the limiter, a stall, a reveal, a tier.
2. **Colour is meaning.** A hue appears only where its meaning applies. If
   you can't say what a coloured pixel means, make it ivory.
3. **Rings and arcs.** Orbits, timers, the coupling gauge, the training run,
   selection reticles and the empire mark are all circles. Reach for a ring
   before a bar. Bars are for short, linear things such as transit and
   project progress.
4. **Precise geometry, generous space.** Use 1px hairlines, a 4px grid,
   aligned baselines and tabular numbers. Leave room around things rather
   than boxing them in.
5. **Explain in place.** Every disabled action says why, in the sim's words.
   Every mechanic term carries a one-line definition on hover or focus. The
   guidance line names the next step; there is no tutorial.
6. **The sim owns the rules.** The UI shows the frame and sends commands. It
   may compare numbers the frame gives it, but it never invents a cost, a
   duration or a reason.

## Colour roles

| Role | Token | Hex | Use |
|---|---|---|---|
| Deep space | `--ink-0` | `#07090d` | page and map background |
| Panel | `--ink-1` | `#0c0f15` | cards inside panels |
| Raised | `--ink-2` / `--ink-3` / `--ink-4` | `#12161f` / `#1a1f2b` / `#252b39` | buttons, hover, tracks |
| Glass | `--veil` | `rgba(9,11,16,.84)` | panels over the map (with blur) |
| Text | `--ivory-1` … `--ivory-4` | `#eee7d6` `#bdb6a6` `#8a8477` `#5c584f` | primary, secondary, label, faint or disabled |
| Hairline | `--line-1` / `--line-2` / `--line-3` | ivory at 7 / 14 / 30% | orbits and dividers / borders / ticks and active |
| **Energy** | `--energy` | `#edb25a` solar amber | energy values, rail, producer glyph |
| **Capacity** | `--capacity` | `#62a8e8` lapis | capacity values, rail, datacenter glyph |
| **Throughput** | `--throughput` | `#b9a4ff` iris | throughput only: the band, the readout, the training ring, the commit button |
| Upkeep share | `--throughput-deep` | `#6e57c9` | upkeep's share of throughput |
| Common | `--common` | `#afa797` stone | always with the cube glyph |
| Volatiles | `--volatiles` | `#86bdb6` sea glass | always with the droplet glyph |
| Rare | `--rare` | `#d39cc0` rose quartz | always with the crystal glyph |
| Success | `--success` | `#7acb9b` verdigris | requirement met, good events |
| Alert | `--alert` | `#ef675c` signal red | stall, offline, shortfall in a cost, bad events |
| Empire | `--empire` | `#e8d7a8` brass ivory | your mark, owned rings, relay links, claim actions |
| **Rival** | `--rival` (`-hi` for small text) | `#18a0b8` deep teal | everything the rival holds, sends or announces, and nothing else |
| Hostile | `--hostile` (= `--alert`) with `--hostile-hatch` | `#ef675c` | your raids and assaults: always with the hatched edge and the hold ring |

Throughput is the hue that belongs to neither energy nor capacity. It exists
only where the two meet. Degraded uses amber because it is a warning;
offline and stalled use alert. Map pigments (`--pigment-*`, `--star-*`) are
for the canvas only and stay muted.

The rival's teal sits between volatiles and capacity, so it was chosen by
distance, not taste. The first candidate (`#3fb3b5`) was only ΔE2000 8.6 from
volatiles sea glass and read as "a volatiles thing" next to the droplet.
`#18a0b8` is darker and more saturated: about 15.9 from volatiles, 15.6 from
capacity and 28.7 from success. A rival world is never red. Red means
something bad is happening to you, or you are about to do something hostile.
The rival is the other side, not an error state.

## Type

| Role | Family | Token | Size |
|---|---|---|---|
| Hero wordmark | Cormorant Garamond 500, caps, +0.08em | `--fs-hero` | 88 |
| The tier moment | Cormorant Garamond 500 | `--fs-display` | 72 |
| End card heading | Cormorant Garamond 500 | `--fs-title` | 34 |
| World name | Cormorant Garamond 500 | `--fs-h1` (32 in panel) | 28–32 |
| Tier and run names | Cormorant Garamond 500 | `--fs-h2` | 21 |
| Interface | IBM Plex Sans 400/500 | `--fs-body` | 13.5 |
| Secondary, reasons | IBM Plex Sans 400 | `--fs-small` | 12 |
| Labels | IBM Plex Sans 500, UPPERCASE, +0.14em | `--fs-label` | 10.5 |
| Numbers | IBM Plex Mono, `tabular-nums` | `--fs-num*` | 11 / 13 / 18 / 34 |

- Serif is for **names and moments**: worlds, tiers, the verdict on a
  surveyed world, map labels (in italic). Never for numbers or buttons.
- Every number is mono with tabular figures (`.num`), so values never
  change width as they tick. Give live numbers a `min-width` in `ch`.
- Labels are small caps by construction: uppercase, letterspaced, ivory-3.
- Small counts in prose are words: "thirteen worlds", "Eleven worlds are
  still dark."

## Space and layout

- 4px grid: `--sp-1` 4 · `--sp-2` 8 · `--sp-3` 12 · `--sp-4` 16 · `--sp-5` 24
  · `--sp-6` 32 · `--sp-7` 48 · `--sp-8` 64.
- One screen: a full-bleed map. Over it sit a 48–52px top bar, the model
  column on the left (`--col-left`), the world column on the right
  (`--col-right`), and a 16px gutter. The map frames the system in the gap
  between the columns (`freeRect`); its outer orbits may run under the glass.
- Panels: `--veil` glass, 1px `--line-2` border, 2px radius, and corner
  registration ticks (`--tick`) like an instrument's engraved plate.

## Shape and line

- Radius is `--radius` (2px) on every rectangle. `--radius-round` only on
  things that are circles. No pills.
- Lines are 1px. Rails are 2.5px. The throughput band is the only thick
  stroke. Dashed means *not real yet*: unbuilt, disabled, en route, idle.
- One shadow colour (`--shadow`), used for floating cards only. Glow
  (`--throughput-glow`) is for throughput moments only.

## Motion

- Durations: `--dur-1` 120ms (hover, focus), `--dur-2` 260ms (panel state),
  `--dur-3` 640ms (values settling), `--dur-4` 1400ms (develop, arrival).
- Easing: `--ease-out` for things arriving, `--ease-in-out` for camera and
  rings. Nothing bounces.
- The world moves continuously. Orbits are evaluated at fractional ticks,
  and transits, projects and the training ring interpolate between ticks.
  Gauge values tween (640ms) when the frame changes.
- Beats: a survey *develops* a body from its sunward limb with a single
  ping. A claim sweeps the owned ring, draws the relay link and pings once.
  A tier advance draws a full-screen ring, ripples it three times and names
  the tier. Each beat plays once and gets out of the way.
- `prefers-reduced-motion`: durations collapse, the star stops breathing,
  reticles stop turning, beats become fades.

## Iconography

`src/ui/Glyph.tsx`. A 16-unit grid, 1.25 stroke, round caps and joins, and
no fills, with two exceptions: the throughput lens (two overlapping rings,
the lens filled) and the empire mark (a ring with a four-pointed star).
Colour comes from `currentColor`. Families: nexus (ring and crosshair),
mining (pick), energy (bolt), datacenter (rack), relay (mast and arcs),
shipyard (ring and hull), military (chevrons), defences (shield). The
materials are a cube, a droplet and a crystal. Each body class has its own
glyph. No emoji, no icon font.

## Map

- Obscured bodies are drawn as hairline outlines with one engraved interior
  arc. Surveyed and owned bodies are lit spheres whose terminator faces
  away from the star.
- Owned bodies get a brass ring and the four-pointed mark. The homeworld
  gets a second ring. The selection is four turning arc segments. Hover is
  a faint ring.
- Relay links run from home in brass. A brass dash marks a live relay.
  Amber and lapis dots carry each colony's output towards home
  (`src/map/flows.ts`). Solid dots arrive. Hollow dots are the surplus the
  empire cannot couple, and they fade along the link. Iris belongs at the
  homeworld, where a quiet halo shows throughput and inward pulses show
  training. A stalled run leaves a broken alert ring. Reduced motion keeps
  the same information in fixed marks.
- A transit is a bowed trajectory: dashed ahead, solid behind, with a ghost
  ring at the intercept and an ETA tag in mono.
- Labels are italic serif, kept out of the panels, and placed to avoid
  collisions. Sub-lines (`SURVEYED · ICE WORLD`) appear only on hover or
  selection.
- The radial projection `r' = R·(r/R)^0.62` gives the inner system room.
  Angles are true.

### The map in a skirmish (`src/map/skirmish.ts`)

- **Sensor coverage** is the union of each owned world's `sensor_radius`. It
  is drawn as a 3% ivory wash with a fine dotted edge, and the edge is left
  out wherever it falls inside another circle. The circles are sampled in
  real space and projected, so they bend with the projection. Coverage fades
  out as the camera flies into a world.
- **Rival worlds** wear the teal ring. Their homeworld gets the second ring
  once it is known. A rival relay link is not drawn: the frame does not say
  how the rival's network is wired.
- **Craft** have one silhouette per kind: a probe dart, a colony diamond, a
  pacify disc, a narrow raid dart with a notched tail, and an assault
  wedge with a bar behind it. Rival craft are teal and their tags begin
  `RIVAL`. A rival raid or assault on one of your worlds is the only threat.
  Its tag turns alert and a beating reticle ring sits on the target. A rival
  probe or colony package is watched, not feared. Your own raids and
  assaults are drawn in the hostile red. Only your own transits get the
  intercept ghost ring.
- **A cut relay** is drawn as a broken, dashed link with an × at the break
  and a `RELAY 0:53` countdown. No flow dots run on it, and the owner ring of
  that world turns dashed.
- **Sites and remnants** are sparse marks. A singular site is a small ivory
  four-point star on the body's rim, ivory because it belongs to nobody. A
  remnant is a dashed alert ring at 60%.
- **The rival's training run** starts with three teal rings running out from
  its homeworld. Before the homeworld is known, the system's outer ring
  flushes teal instead. It plays once.
- **No reach ring.** Expedition range is not a radius: travel time depends
  on both bodies' orbits at launch, and every target already shows its own
  time and window. A ring would claim a precision the frame does not give.

## World view

Selecting a body flies the camera into it: one continuous zoom, never a cut
(`src/world/`). The icon becomes a lit, slowly turning globe centred in the
free area, sized by role (planet 45% of view height, giant 50%, moon 39%,
cluster 36%). Kind decides what a world looks like and traits vary it: oceans
and weather for habitable worlds, bands and rings for giants, a rock among
rubble for clusters, always-active lava for volcanic worlds, clean ice for
compute worlds, plain craters for barren worlds. What the player has not
surveyed stays a telescope image. Industry is light, seen best at night, in
the family colours; giants and clusters work from orbit. A held world wears
its holder's colour (brass for you, teal `#18a0b8` for the rival) on its
ring, glyph, caption and lights, always through `ownerColour()`. Singular
sites are one-off landmarks: a dormant array's lattice, a deep vein's rose
seam, a tidal furnace's hot band. The globe is never labelled; a small
caption below gives class and what we know.

## The coupling gauge

This is the signature widget (`src/ui/CouplingGauge.tsx`). A 240° dial with:
energy on the outer rail, capacity on the inner rail, and between them the
throughput band. The band reaches only as far as the shorter rail. It is
split into upkeep (deep iris), training (iris, or alert when stalled) and
free (hatched iris). A radial cursor marks where coupling stops. Past it, the
longer rail runs on as heavy dots ("idle") and the limiter's rail as fine
dots ("shortfall"), so you can see the gap. A notch marks what the next
training run needs. Corner readouts name the limiter. Keep this widget
visible whenever compute is relevant, and never restyle its colours.

### Previews

Hover or focus a world action to inspect its cost and result before paying
(`src/ui/preview.ts`, `src/lib/previewMath.ts`). Dashed amber and lapis
extend the affected rail. Iris extends only where more throughput couples,
so an upgrade that adds only idle energy or capacity shows a longer rail and
an unchanged band. Keep the live dial on the same scale, reserve room for
the one-line verdict, and show material shortfalls beside their balances in
the top bar. Disabled actions keep the sim's reason and still preview.

## The match (skirmish)

One human, one scripted rival, one system. The opening's look holds; a
skirmish adds a second side and the means to hurt it.

- **Rival strip** (top bar, after your model). A run ring, which is an arc
  when progress is known and a slowly turning dashed ring when it is hidden,
  around a teal diamond. Then the rival's name label, its tier in serif, its
  world count, and a fixed-width run slot: `→ Strategic`, `1:24 left`,
  `progress unknown`, `stalled` or `not training`. The slot keeps its width,
  so the bar never jumps. A run that would win the match turns the slot
  alert.
- **Advisor** (where the opening has its guidance thread). On the left, the
  race: one row of tier pips for you (circles) and one for the rival
  (diamonds), up to the winning tier. On the right, either what wins ("First
  to Strategic wins, or take Antares.") or one observation from the frame:
  an inbound raid or assault, a cut relay, a rival run, a stall, a launch
  window, a material nobody is bringing in, or the limiter. Urgent facts
  stay while they are true. Advice is said for 30 ticks, then rests for 240.
  Nothing more urgent is ever hidden behind advice (`src/lib/advisor.ts`).
- **Announcement.** When the rival begins a run, a plate drops in at the top
  of the map: the kicker, the target tier in serif, and whether finishing it
  wins. It does not pause the game. It leaves after 9 s, or when the run
  ends.
- **Worlds have roles.** The world column leads with the role (serif) and
  its rule. The levels and the banned families come from the frame's
  infrastructure rows, never from a table here. A site gets its own ivory
  block. Chips name the holder (teal), a remnant, the garrison, a cut relay
  with its countdown, and "out of sensor range". Families with no output
  number get one line saying what they are for.
- **Expeditions.** Survey, claim, pacify, raid and assault share one card:
  the kind, travel time now, the origin, the launch window when the sim
  offers one ("window: 23 s if sent in 18s"), what it does, the cost, and the
  button. A disabled card shows the sim's reason. Raids and assaults sit
  under a separate **Hostile** label, with a hatched alert edge. Their
  button is a **hold-to-send** control: hold the pointer, Enter or Space for
  `--hold-ms` (700 ms) while a ring fills, and let go early to cancel. An
  assistive-tech click arms it, and a second activation within 4 s sends. An
  assault shows strength against defence on one track, with the sim's
  numbers and a plain verdict.
- **Numbers that grow.** Stockpiles in the top bar use `fmtCompact`: exact
  below 10 000, then `48.2k`, `312k`, `1.2M`. They are never rounded up and
  never wider than six characters. Everywhere else numbers stay exact.
- **Result card.** One card for each of won or lost by the model or by
  conquest. Its top rule is iris for a win by the model, brass for a win by
  conquest, and teal for any loss, never red. The card states the time, worlds (yours · theirs), both tiers
  and peak throughput, then offers New skirmish, Look at the system and
  Title. Losing is said plainly and briefly ("Sovereign 2 reached Strategic
  first. Yours stands at Analytical."). Once the match is decided nothing
  steps, no action is offered, and the top bar's speed controls become a
  way back to the result.

## Voice

Terse, concrete, a little dry, like an engineer's log.

- Do: "Probe arrived at Vesper. Traits revealed." · "Throughput is held by
  energy. Raise it first." · "Training stalled: throughput 40 of 70.
  Restore energy and it resumes by itself."
- Don't: "Awesome! You surveyed a planet!" · "Oops, not enough resources :("
  · "Click here to learn more about throughput!"
- Use plain words for mechanics, and put numbers in the sentence. Say what
  happens next, not how the player should feel. Use British spelling
  ("optimisation", "defences").
- Define a term where it first appears (`<Term k="throughput">`). Don't
  repeat the definition in prose.

## Do and don't

| Do | Don't |
|---|---|
| Use iris only for throughput | Tint a button iris because it looks nice |
| Show the sim's `reason` under a disabled control | Disable silently or with a generic "unavailable" |
| Put costs you can't afford in alert, per material | Turn the whole cost line red |
| Make primary actions ivory, the commit action iris, claims brass, repairs alert | Fill every button: routine upgrades are quiet hairline buttons |
| Reach for a ring for long processes | Use spinners |
| Animate values settling into place | Animate idle UI for attention (no pulsing "new!" badges) |
| Draw unknown things as outlines | Show fake detail for obscured bodies |
| Use teal only for what the rival holds, sends or announces | Paint the rival red, or use teal as a second accent |
| Make raids and assaults hold-to-send, under their own label | Put a hostile order one click from a claim |
| Say "progress unknown" when the frame says null | Guess the rival's progress from its tier or the clock |
