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
| Agent share | `--alloc-agent` | `#9887e6` | a running agent's bead on the band and in the ledger; an agent's name in the log |
| Research share | `--alloc-research-bg` | iris at 22% | the research segment's dotted ground |
| Shed | `--shed-fill` / `--shed-edge` | alert at 9% / 72% | a load the sim has shed: dashed ghost past the coupling cursor |
| **Ascension** | `--ascend` (`-glow`, `-soft`) | `#d9ccff` iris raised toward white | the ascension only: its site mark, beam, plate, tracker and the last beat |
| **Strike** | `--strike` (`-glow`, `-glow-hex`, `-soft`) | `#ffe2d4` white-hot, glow `#ff9678` | warheads only: a salvo's head and tail, a target's crosshair, the rack's ready slots, the strike composer's edge |
| Dead | `--dead` / `--dead-line` | `#6d675e` ash | a destroyed world: its broken ring, its chip, the destruction plate |
| Incident | `--incident` (= `--alert`) | signal red | an incident card's edge, mark and urgent clock |
| Local stock | `--local` / `--local-line` | ivory, dashed | a world cut off and running on its own stock |
| **Players** | `--player-0` … `--player-3` (via `.pl-N`) | brass, teal, orchid `#a866e8`, citron `#a5cf45` | one per seat at a table (`frame.players[].colour`); always with the seat's mark and name |
| Defeated | `--defeated` (= `--ivory-4`) | faint ivory | a player out of the match: struck mark and name, its worlds remnants again |

Throughput is the hue that belongs to neither energy nor capacity. It exists
only where the two meet. Agents and research are shares *of* throughput, so
they are iris too, told apart by texture (beads, dots), never by a new hue.
The ascension's light is the same iris lifted toward white: it is what all
that throughput is finally for. Degraded uses amber because it is a warning;
offline and stalled use alert. Map pigments (`--pigment-*`, `--star-*`) are
for the canvas only and stay muted.

A warhead is not a fleet, so it is not drawn in an owner's hue: the arc
and the tail carry the owner's colour, the head is `--strike`, a white-hot
point that nothing else on the map uses. A dead
world is ash, not red: red is for something happening now, and a destroyed
world is past.

The rival's teal sits between volatiles and capacity, so it was chosen by
distance, not taste. The first candidate (`#3fb3b5`) was only ΔE2000 8.6 from
volatiles sea glass and read as "a volatiles thing" next to the droplet.
`#18a0b8` is darker and more saturated: about 15.9 from volatiles, 15.6 from
capacity and 28.7 from success. A rival world is never red. Red means
something bad is happening to you, or you are about to do something hostile.
The rival is the other side, not an error state.

At a table of three or four the first opponent keeps that teal, so a duel
and a table read the same, and the next two take orchid and citron. Orchid
is redder and far more saturated than throughput's iris; citron sits in the
one free part of the wheel, the yellow-greens between amber and verdigris.
Both were checked against brass, teal, each other, alert, iris, amber and
lapis in normal vision and with protanopia, deuteranopia and tritanopia
simulated. Colour never carries a player alone: each seat has a mark (your
four-pointed star, then a hollow diamond, triangle and square) drawn the
same way on the map, in the log, on plates and in the table, and a name.
A `.pl-N` class sets `--pc` and rebinds the `--rival` tokens, so anything
drawn "in the rival's colour" wears the right player's colour inside it.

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
  A tier advance draws a full-screen ring, draws the tier's sigil stroke by
  stroke, ripples three times, names the tier and lists what it made
  possible in the sim's words (`model.next_benefits` of the frame before).
  An ascension starting is the heaviest beat (see The ascension). Each beat
  plays once and gets out of the way.
- `prefers-reduced-motion`: durations collapse, the star stops breathing,
  reticles stop turning, beats become fades.

## Iconography

`src/ui/Glyph.tsx`. A 16-unit grid, 1.25 stroke, round caps and joins, and
no fills, with two exceptions: the throughput lens (two overlapping rings,
the lens filled) and the empire mark (a ring with a four-pointed star).
Colour comes from `currentColor`. Families: mining (pick), energy (bolt),
datacenter (rack), shipyard (ring and hull), military (chevrons), defences
(shield). The relay (mast and arcs) is a state now, not a family: it marks a
link, and a cut one. Recycle is two arrows turning back on each other; a
free berth is a dashed ring. The materials are a cube, a droplet and a
crystal. Each body class has its own
glyph. No emoji, no icon font. The ascension complex is a spire on an
ellipse with a halo; an agent is a dashed ring round a core; research is a
stair. A battle is a world between two facing arcs with a spark at each
front: distinct from the blockade's cordon and the hold's filling ring.

### The tier sigil (`src/ui/Sigil.tsx`)

A mind's tier is one mark, used for you (brass) and the rival (teal)
everywhere a tier is shown: the top bar, the rival strip, the advisor's race,
the model header, the path to win, the training card, the tier beat, the
plates and the result card. It is cumulative, so a higher tier contains the
lower ones: Foundation a ring and a centre; Analytical an inner ring;
Strategic four cardinal hairlines; Transcendent two counter-arcs with end
beads; Superintelligence a fine outer ring, diagonal rays and a star core.
While a run is under way the next tier's strokes are drawn faint and dashed,
and fill (`stroke-dasharray` over `pathLength=1`) with its progress. When
the rival's progress is unknown they stay faint and breathe; nothing is
guessed.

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

### The map with rivals (`src/map/skirmish.ts`)

- **Sensor coverage** is the union of each owned world's `sensor_radius`. It
  is drawn as a 3% ivory wash with a fine dotted edge, and the edge is left
  out wherever it falls inside another circle. The circles are sampled in
  real space and projected, so they bend with the projection.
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
- **An ascension** (either side) starts with five rings in `--ascend` running
  out from its site, further and slower than a run's. While it channels,
  the site wears a fine iris ring with four turning rays and, when progress
  is known, a progress arc; a slow pulse breathes outward. Interrupted, the
  rays stop and the ring goes dashed. The site's sub-line reads `ASCENDING`
  or `RIVAL ASCENSION`, with `INTERRUPTED` when it is. A built complex on
  your world gets a small iris spire on the rim.
- **Fleets** are three darts in a V: a formation, not one craft. The tag carries what is
  aboard when known (`FLEET 4·6  1:12`, warships·ground forces). A rival
  fleet bound for one of your worlds is a threat like a raid: alert tag and
  the beating reticle. Your own attacking fleets are hostile red; a move
  between your worlds is brass.
- **Forces** sit under a world as a small mono tally (`3·5`) in the holder's
  colour. A rival tally seen only in the past is drawn at 55% with a dashed
  underline: last seen, not known.
- **A siege** is a cordon: a slowly turning ring of short arcs in the
  attacker's colour around the world; during a hold, an outer arc fills as
  the hold runs out. A tag names it
  (`BLOCKADE`, `HOLDING  0:33`, or for the rival at yours `BLOCKADED`,
  `OCCUPIED  1:10`). A world you just took and that is still settling wears
  a dotted ring and `SETTLING · 1:23`. A homeworld keeps the second ring
  that marks the conquest target.
- **Repairs needed** lists world, installation and damage above the selected
  world. Offline comes first. Selecting a row opens the right tab and
  highlights the order. Queuing the repair clears that row. Map labels show
  damage when there is no more urgent warning.
- **A battle** (stage 12) is not a cordon: two solid arcs meet round the
  world, the attacker's centred on the left and the defender's on the right,
  each as long as its share of the strength this round, so the line moves
  as the fight turns. The defender's fixed defences are the inner, dashed
  part of its arc. Where they meet are ivory fronts with short spark
  strokes, and each round lands as one ring flashing out. Under a relief
  the hold's outer arc keeps running. The tag reads `ORBIT BATTLE 4 v 6`
  (or `GROUND BATTLE`), your side first, with the hold clock when one runs;
  it is alert at a world of yours, your colour when you fight, the
  attacker's between others. A world's sub-line says `ORBIT BATTLE` too, so
  the map reads without the card. Reduced motion keeps the arcs and drops
  the flash and the sparks.
- **The composer on the map.** While the composer is open the order is drawn
  as a dashed route from origin to target with a ring on each end (hostile
  red for an attack on a rival world, brass for anything to your own). While it is picking an end, the map shows a
  crosshair and a click sets that end instead of selecting.
- **No reach ring.** Expedition range is not a radius: travel time depends
  on both bodies' orbits at launch, and every target already shows its own
  time and window. A ring would claim a precision the frame does not give.

## The camera and the planet portrait

**The camera stays where the player put it.** Selecting a world (on the map,
in the system list, from a log line, a "Show" link or the advisor) opens its
card and marks it on the map; it never moves or zooms the map. Pan, zoom and
C (recentre) are the only moves, plus one on request: the card head's
**show on map** control (the recentre glyph) centres that world at the
current zoom. The fly-in and the close-up mode are gone. Zooming in by hand
still turns bodies into globes. Because the map no longer moves to it, a
selected world sitting at a panel's edge puts its label out into the open
map when a side there is clear, rather than under the card.

**The planet lives in the card** (`src/ui/Portrait.tsx`). A 104 px portrait
heads the world card, beside the kicker, name and chips: the same globe the
world renderer draws (`src/world/`), lit from the star's true direction and
turning with sim time, with its lights, platforms and sites. One portrait
serves the session: its canvases and WebGL context are made once and moved
into whichever card is open, so selecting worlds never opens new contexts
(browsers drop the oldest, the map's, past about sixteen). It redraws on a
new frame and otherwise about twelve times a second, which at its size looks
the same as every frame; under reduced motion it redraws only when the frame
or the light changes.

Kind decides what a world looks like and traits vary it: oceans
and weather for habitable worlds, bands and rings for giants, a rock among
rubble for clusters, always-active lava for volcanic worlds, clean ice for
compute worlds, plain craters for barren worlds. What the player has not
surveyed stays a telescope image. Industry is light, seen best at night, in
the family colours; giants and clusters work from orbit. A held world wears
its holder's colour (brass for you, teal `#18a0b8` for the rival) on its
ring, glyph, caption and lights, always through `ownerColour()`. Singular
sites are one-off landmarks: a dormant array's lattice, a deep vein's rose
seam, a tidal furnace's hot band.

The ascension complex is the last landmark, drawn on the overlay rather than
by the shader: a spire standing out of the ground beside the datacenter it
needs, its tip lit in `--ascend`, on a foreshortened ring that fills with
the sequence's progress. While a sequence channels, a beam rises from it
with rings climbing; interrupted, the beam goes dark and dashed. The
rival's site shows the beam alone, because its industry is not ours to see.
Worlds without ground (giants, clusters) show the map mark only.

## The coupling gauge

This is the signature widget (`src/ui/CouplingGauge.tsx`). A 240° dial with:
energy on the outer rail, capacity on the inner rail, and between them the
throughput band. The band reaches only as far as the shorter rail. It is
split, in the sim's service order, into upkeep (deep iris), training (iris,
or alert when stalled), agents (one bead per running agent, cut by a hairline
of ink), research (iris dots on a faint ground, one share per running
project, oldest first) and free (hatched iris). A
radial cursor marks where coupling stops. Past it, the longer rail runs on as
heavy dots ("idle") and the limiter's rail as fine dots ("shortfall"), so you
can see the gap. A notch marks what the next training run needs. Corner
readouts name the limiter. Keep this widget visible whenever compute is
relevant, and never restyle its colours.

### The three-way choice: the ledger

Under the dial in a match, a ledger of five cells in the band's order:
Upkeep, Training (Ascend during the ascension), Agents, Research, Free. Each
cell has a 4px strip in its segment's texture, a sentence-case label, the
reserved number, and a note (running, stalled, interrupted; beads for agents;
for research one progress hairline per project, a paused one dashed in alert,
or idle). Agents and Research are
buttons that open the mind drawer on their tab. It is how training, agents
and research compete without a pie chart: one band, one order, one ledger.

**Shed load is state, not an event.** When the sim sheds, the shed load
keeps its place on the dial as a dashed alert ghost running on from the
funded end past the coupling cursor, so you see how far throughput would
have to reach. Its ledger cell turns alert with a dashed strip, and the line
under the dial names what is shed and why, from frame numbers only:
"Propulsion and Logistics paused. 19 more throughput runs it; capacity is the
limiter." ("2 research projects paused" when more than one is) or
"Ascension interrupted: Rime's relay is cut." Each paused project keeps its
own ghost. Shedding order is the contract's (research, the newest project
first, then agents newest first, then training); the UI never decides it.

### Previews

Hover or focus a world action to inspect its cost and result before paying
(`src/ui/preview.ts`, `src/lib/previewMath.ts`). Dashed amber and lapis
extend the affected rail. Iris extends only where more throughput couples,
so an upgrade that adds only idle energy or capacity shows a longer rail and
an unchanged band. Keep the live dial on the same scale, reserve room for
the one-line verdict, and show material shortfalls beside their balances in
the top bar. Disabled actions keep the sim's reason and still preview.

Mind actions (deploy, retire, start research, begin training) preview the
new split: the incoming share is drawn in `--alloc-incoming` at the end of
its segment, a retiring agent's bead is outlined, and the ledger shows each
changed cell's value after with a signed delta. The verdict is one line from
frame numbers: "Free 665 → 583." and, when a single cut relay would no
longer fit, "A cut relay on Rime would pause Power Systems first." The
project named is the newest running one, or the one being started, since the
sim serves projects in the order they began. An agent is named there when it
is the one being deployed, or the running agent with the highest
`deploy_order`. Pins: `?preview=deploy:scout_director`,
`research:power_systems`, `train:next`.

## The mind (`src/ui/Mind.tsx`)

The mind is a drawer, not a page. It docks inside the map column against the
model column, below the advisor, so the gauge it spends from stays in view
while you choose. It opens from the ledger's Agents and Research cells, or
with A and R (the same key closes it; Esc closes it first); arrow keys move
between its two tabs. Plates and toasts move into the space beside it.

- **Agents**: one row per agent in the frame's order: a dashed ring that
  fills when running, the name, its state (running / suspended / available),
  its throughput reservation, its effect in the sim's sentence, and, faint,
  what it would do at the next tier ("At Strategic: …") beside that tier's
  sigil. A suspended agent says why. Deploy and Retire preview the split.
  The latest act any agent took is quoted at the top, in its own words.
- **Research** can run one project per track while resources allow.
  The panel lists projects under way first,
  oldest first (the order the sim serves them), one compact row each: name
  and level, percent or "paused", its own progress bar, then time left and
  its reservation, or, paused, why ("Needs 55; 36 is free. Older projects are
  served first.", or, when a later, smaller one runs past it, "Later projects
  that fit run meanwhile."), and its own hold-to-abandon. One line under the list
  says what abandoning does: "Abandoning frees its throughput; the progress
  is lost and materials are not refunded." The tab carries the count (running, +paused in
  alert). Training, Construction and Conquest each connect two level-one
  prerequisites to a specialization. Show each payoff and progress toward
  unlocking it. A player can abandon their first specialization project
  to change course. Completing its first level commits them for this match.
  Supporting and independent research remain available. Selecting a track
  shows the next level's effect, time, reservation and cost, along with
  the engine's reason when Start is disabled.
- **Training** stays in the model column: the next tier's sigil and name,
  the stakes, what the tier adds (`next_benefits`), its requirements, its
  material cost with shortfall and wait, and Begin training. A run under way
  shows progress, why it is stalled, and Abandon.
- **Deliberate cancels.** Abandoning a run, the ascension or a research
  project is a hold-to-confirm control (`HoldConfirm`, `--hold-ms`), with
  "Progress is lost; materials are not refunded." beside it.

## Technology tree (`src/ui/TechTree.tsx`)

Open **Research & upgrades** on the start screen, press **T** while playing,
or follow **Tech tree** from the model panel. A building name on a world
opens that installation at its next level. The Research drawer links back to
the whole tree. The addresses `?tree=research` and `?tree=upgrades` open the
same views before play.

The dialog uses `--tech-width` and `--tech-height`. Model sigils run across
the top. In Research, two supporting technologies converge on each
specialization. In Upgrades, each numbered step shows the price for that
step alone. The benefit table shows totals by level and highlights the gain
over the previous level. A zero gain is distinct from a level that cannot be
built. Gas giants have a separate volatile row in the pregame chart. Links connect the two views and the required model tiers.
The engine supplies prerequisites, costs, effects and world limits. During
play, the selected colony supplies the actual quote for the next upgrade.

Browsing never places an order. A local clock pauses and returns to its
previous speed on close. A hosted clock stays under the host's control.

## The start screen (`src/ui/StartScreen.tsx`)

There is one game, and the start screen sets it up. Nothing on it names a
mode: no mode cards, no "skirmish", no "full match".

- **Order.** The mark and Research & upgrades link, the title, one
  italic serif line ("One star, 21 worlds, and two minds racing to
  ascend.", the worlds counted from the system behind it), one plain
  paragraph that says what the game is: the model runs on throughput, the
  lesser of energy and datacenter capacity; survey, claim, balance the two,
  train it tier by tier; the first mind to complete its ascension wins, and
  so does the last sovereign standing. With an empty table the line is "One
  star, 21 worlds, and one mind, racing only the clock." and the paragraph
  ends "Completing its ascension wins; the clock keeps the score." Then the
  table, then **New game**
  with the seed, Continue, the quiet "Join a hosted match", and the keys.
- **The table** is the centre of the screen and is drawn as the lobby draws
  one: hairline rows, each seat in the colour and mark it will wear, the
  name in serif. You first ("You", "Sovereign 1" on the right). Each rival
  is named as the game will name it (Sovereign 2 to 4) with its personality
  as a three-way segmented choice (Easy, Standard, Aggressor) in its colour
  and that personality's line beneath in italic serif; × drops it, the last
  one too, and "+ Add a rival" adds one, up to three. An **empty table** is
  the same game alone: You, then one italic line where the rivals would sit
  ("No rivals: every world here is yours to take."). Never "solo mode": it
  is a table with no one else at it. A build that cannot play alone (an
  engine from before stage 9, found by a probe at load) keeps the last ×
  away, and a remembered empty table there falls back to the default. The
  table is remembered (one list, `starforge.table`, `[]` included; a first
  visit after the per-mode lists carries over the one last used). A first
  visit is set with **one
  Standard rival**: it defends, relieves its sieges and takes weak
  colonies, so a newcomer meets a rival that plays the whole game without
  coming for their worlds in the first minutes, as an Aggressor would, or
  never contesting anything, as Easy would.
- **The system behind it** is the one this seed and this table make: the
  preview is the same `newGame(seed, "full", table)` that New game runs, so
  adding a rival grows the system (21, 27, 35 worlds) where it is drawn. An
  empty table goes to the sim as `rivals: []`, never omitted (omitted means
  one rival); alone, the system is the duel's, its second home an ordinary
  unclaimed world.
- **Continue** offers the most recent save, whatever its rules. One kept
  under rules the game no longer starts (an opening or a skirmish from
  before there was one game) loads and plays as it was and says "earlier
  rules" (its tip says which). Each ruleset keeps its own slot, so a new
  game never overwrites an old save. A save from before the current rules
  (stage 10: no capital, overdrive or relay families) cannot be continued:
  the engine refuses it (`invalid_snapshot`), and one with no rules mark is
  never tried. It shows in a dashed group, "From an earlier version of the
  game: it cannot be continued.", with its tier, worlds and clock and a
  quiet **Clear**. It never crashes Continue or fails silently.
- **Dev escapes**, never in a player's way: `?mode=opening|skirmish`, or
  the dev panel's "rules for a new game · dev only" row, start new games
  under a fixture ruleset. The start screen then says so in a dashed mono
  note ("DEV Skirmish rules: no agents, research or strikes; first to
  Strategic.") with "Back to the game". It is not remembered: a plain
  address is the game again.
- **Height.** Under 960px high the mark goes and the title steps down;
  under 860px the rest tightens, so a table of four with Continue and the
  keys fits 1280 × 800.

## The game

One human, none to three scripted rivals, one system, and the whole climb:
five tiers, agents and research, fleets and strikes, the exchange, and the
ascension as the last run. The opening and the skirmish survive only as
rulesets of the engine (its fixtures, the tests, the dev escape) and in
saves made under them; they look as they always did.

- **The first minutes** teach what the opening taught, through the advisor
  line (`src/lib/firstSteps.ts`): survey a world, claim worlds until the
  first run can start (a game's needs three, and the line says how many
  you have), raise throughput, start training, see it through, with the
  five steps as dots after the race. The steps are read from the frame by
  the engine's own rule for the opening's thread. Only what is urgent (an
  inbound raid, a cut relay, a siege, a salvo) interrupts them; advice about
  later things (launch windows, the exchange, scarce materials, a
  rival's ordinary run, which the plate and the top bar already say) waits
  until the model is Analytical. While one side of the coupling is already
  being raised and the two are level, "Show" points at the other.
- **Alone** (an empty table; `isSolo` in `src/lib/players.ts`): everything
  that answers another player goes. No rival strip or table in the top bar
  and no table panel; the path to win is your line only, without legend or
  comparison; the advisor's race is your sigil alone and its objective is
  "Complete the ascension to win; the clock keeps the score."; the defence
  chip shows only on a world where a remnant holds out (pacifying is the one
  fight left); the arsenal, interception and strike blocks stay hidden; the
  defence lattice and ground defences fold into one closed **Defences** group
  at the foot of a world ("no one else is here to attack"), still there and
  still buildable. Shipyard, military works, sensors and fleets stay:
  pacifying a remnant takes a fleet. Glossary terms that speak of captors,
  raids or rivals (ascension, sensors, garrison, cut off) have solo wording.
  The result card is the climb: "Won · the ascension, alone", the tier as
  title, "Alone with the star, your mind ascended in 25 min, on 5 worlds.",
  and Time, Worlds, Tier and Peak throughput with no second column. A solo
  save's Continue line names no rival.
- **Quiet until it matters.** Agents and research are listed in the frame
  from the first tick, locked; until one can be deployed or started (or
  the model is past Foundation) the gauge keeps the plain Upkeep · Training
  · Free split, the mind stays shut and A and R do nothing. A family the sim
  keeps for later on a world (a tier or a research to reach first:
  shipyard ring, military works, strategic arsenal, ascension complex) is
  one quiet line under **Later**, its name and the sim's reason, until it
  can be built. The exchange stays the small glyph beside Stock.

- **Top bar.** Your model is its sigil and tier name (no label). In a game,
  the wordmark goes at 1760px wide and below, and the Stock, Throughput and
  limiter labels at 1600px and below: the limiter lives on the gauge, and so
  does the allocation. The bar fits 1280 with a cost preview showing.
- **Rival strip** (top bar, after your model). The rival's sigil, its next
  tier's strokes filling with its run (faint and breathing when progress is
  hidden, grey when stalled, iris-white when it ascends). Then the rival's
  name label, its tier in serif, its world count, and a fixed-width run slot:
  `→ Strategic` or `→ Ascension`, `1:24 left`, `progress unknown`, `stalled`
  or `not training`. The slot keeps its width, so the bar never jumps. A run
  that would win the match turns the slot alert.
- **Advisor.** On the left, the race: both sides' sigils, side by side
  (and the first steps' dots through the first minutes). On the right,
  either what wins ("First to complete the ascension wins, or take
  Antares."; under the skirmish fixture "First to Strategic wins, or take
  Antares.") or one observation from the frame: an
  inbound raid or assault, the rival's ascension, a cut relay, a rival run, a
  stall, a launch window, a material nobody is bringing in, or the limiter.
  Urgent facts stay while they are true. Advice is said for 30 ticks, then
  rests for 240. Nothing more urgent is ever hidden behind advice
  (`src/lib/advisor.ts`). While a plate is saying something, the line does
  not say it too: a rival-run plate hides the rival-run observation.
- **Announcement.** When the rival begins a run, a plate drops in at the top
  of the map: the kicker, the target tier in serif, and whether finishing it
  wins. It does not pause the game. It leaves after 9 s, or when the run
  ends.
- **Worlds have roles.** A world's role and its kind's rule (the levels and
  banned families, from the frame's infrastructure rows, never from a table
  here) are on the kicker's hover. A site gets its own ivory block. Chips
  name the holder (teal), a remnant, the garrison, a cut relay with its
  countdown, and "out of sensor range".
- **The world card** (`src/ui/WorldPanel.tsx`) fits without scrolling. An
  owned, built-up world fits at 1440 × 900 and scrolls under a third of
  its height at 1280 × 720 (measured on `card-home`). Every order is one
  click from the first view.
  - **Head:** the portrait, kicker (class, parent, show on map, close),
    name (28 px serif) and chips; then, for your worlds, the output line
    (energy, capacity, each material a second, the mined one underlined).
    The relay is quiet while it holds: it is built in, so a connected world
    says nothing about it. It is loud only when cut ("Relay cut · back in
    0:40") or cut off.
  - **Above the tabs:** the potentials, then whatever is happening to the
    world (a siege, its own stock when cut off, craft on the way).
  - **Tabs:** **Surface** (Build when the world has no orbit), **Orbit**
    with `used/total` berths, and **Forces** when there is anything to
    show. Each tab carries a dot: alert for something damaged, iris for
    work under way. The tab is kept from world to world. A lit installation
    (a "Show" link, a log line) opens the tab it sits on.
  - **An installation is two lines.** First its glyph, name (purpose on
    hover), condition chip, effect in its stat's colour (`⚡ 15 → 30`, the
    stat named on hover), level pips or "not built", and the recycle
    control. Then its order: cost against what you hold, time, the wait
    when short ("· in 12 s", "· no income"), and Build, Upgrade or Repair.
    A compact comparison shows the change in support, range or defences.
    Mines and harvest platforms show the world's income per tick before
    and after construction, including all materials whose yields change.
    Warnings, an outage clock, the ascension channel and work in progress
    sit under it.
  - **Refusals are said once.** The same sentence on two or more rows
    goes once at the head of the tab ("The blockade stops work in orbit.").
    A row short of a material keeps its marked cost and wait, and the head
    says "Not enough rare for 2 builds here." with the fix under it. Each
    button stays described by its own reason.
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
- **Result card.** One card for each of won or lost by the model, by the
  ascension, or by conquest. Its top rule is iris for a win by the model,
  `--ascend` with a soft glow for a win by the ascension, brass for a win by
  conquest, and teal for any loss, never red. A model or ascension result
  wears the winner's sigil. The card states the time, worlds (yours ·
  theirs), both tiers with their sigils and peak throughput, then offers
  **New game** (the game, against the remembered table), Look at the
  system and Title. A save under the opening's earlier rules ends at
  Analytical with its own card: "Earlier rules: the end of this game",
  Keep playing and New game. Losing is said plainly and briefly ("Sovereign 2 reached Strategic
  first. Yours stands at Analytical."). Once the match is decided nothing
  steps, no action is offered, and the top bar's speed controls become a
  way back to the result.

## War (`src/ui/Composer.tsx`, `Forecast.tsx`, `War.tsx`)

War is a second instrument inside the match. It follows the same rules: the
frame and the preview say every number and every rule sentence, unknowns
are drawn as unknowns, and anything hostile is held to send.

- **Forces and building.** A world you hold shows **Forces** (warships and
  ground forces as glyph tallies) with Send from here… and Reinforce…, then
  one row per unit: the strength and `used/total` support (alert when full),
  a count stepper capped by the support left, the total cost and time from
  the `build_unit` preview, a progress ring with "Next in 0:13 · 2 waiting",
  Cancel waiting (waiting units are refunded; the one in progress finishes),
  and the sim's reason when it cannot build. Units are paid up front and
  share one queue per world. A rival world shows "Forces here" in sensor
  range, or "as last seen".
- **Orbit and surface.** Orbital installations sit in the card's **Orbit**
  tab, led by a row of berths and "3 berths, 1 free". A taken berth carries
  its installation's glyph. One being recycled shows the recycle glyph,
  dashed, with "· one freeing". A free berth is a dashed ring with a +: it
  invites a build, and pressing it lights the first family that can go
  there. A full orbit says so once at the head of the tab, with "Recycle one
  to free a berth." when one can be. A family's purpose is
  `infra.description` when the frame sends it, on the name's hover.
- **Mining focus.** Every surveyed world shows its **Common, Volatiles and
  Rare potential** as trait rows, in the same form as energy potential and
  build capacity: three dots in the material's colour, then LOW, MEDIUM or
  HIGH (`Traits.yields`). The worked one is tagged "· mined". A mine on a
  world of yours has a three-way choice on its row: three segments in the
  material colours, each with what it would bring in ("+4/s"; the trickle
  of the other two and the yield on hover), the worked one lit with an
  underline in its colour. One click switches (`set_mining`). A switch
  retools the mine: each option says what it costs before you press it
  ("⏱ 10 s idle", from `retool_ticks`), and while it retools the lit option
  reads "retooling 0:07" and one line under the row says why the income is
  zero ("The mine makes nothing meanwhile… Switching again starts the
  retool over."; a harvest platform keeps producing, and the line says so).
- **Where to get a material.** An order refused for want of a material
  points at the fix in the sim's terms (`src/ui/MaterialFix.tsx`, from
  `src/lib/mining.ts`). Best is a mine of yours that could work it: "No mine
  of yours works rare. Cinder's would bring in +4/s." with **Switch ⏱ 10 s
  idle**, one click that says its retool. Next is the exchange ("…or trade for it at the exchange." with
  **Exchange…**), then the known world that yields it best. A cut-off world
  can only switch its own mine. The system list shows three small yield
  bars per known world (the worked one underlined) and orders each group by
  one material with **Richest in** Common, Volatiles or Rare.
- **Recycling.** A built installation of yours has the recycle glyph on its
  row. Pressing it opens one confirming step in the row (no modal): "Recycle
  all 2 levels: ⬡ 90 ◈ 19 ◆ 24 back in 6 s, and its berth frees when it
  ends. Loses energy 30." with **Keep** and **Recycle**; a refusal shows the
  sim's reason under a disabled Recycle. While it runs the row reads
  "Recycling: its berth frees in 0:05". The log says what came back.
- **The fleet composer** is the centrepiece: a drawer in the map column (the
  mind's slot; one drawer at a time), titled by purpose: Attack, Relieve,
  Reinforce, Withdraw to, Fly by. From and To are buttons; either can be
  picked on the map. From lists every world with forces, including a siege
  of yours ("your siege"), since a fleet holding a blockade can withdraw to a
  world you own (and only there). Steppers choose warships and ground forces
  "of N". Under them, from the `send_fleet` preview: "Lands in 2:18" (with
  the launch window, "or 1:50 if sent in 0:12"), a race line when a rival
  fleet is bound for the same world ("0:08 before Sovereign 2's fleet" or
  "After Sovereign 2's fleet, which lands in 0:26"), then the forecast. A
  fight (attack, relief) opens with everything the origin has and sends on
  hold; a move opens with one warship and sends on a plain button.
  Withdrawing from a siege opens with the whole siege, because the last
  warship must take the troops. Flights cannot be recalled: the hold says
  so. Esc closes the composer, or first stops picking.
- **The forecast** (`ForecastView`) reads like the battle it predicts:
  a verdict line with its glyph ("Lands; the hold begins", "Takes orbit; a
  blockade, no landing", "Takes orbit; the landing fails", "Lost in orbit";
  for a relief, "Relieves the world" or "Wins back orbit"), then one row per
  stage. Orbit and
  Landing each get a versus track (your strength from the left in your
  colour, their defence as a tick, the sim's numbers) and a loss line in
  time, since battles are fought in rounds ("Wins in about 15 s, losing 2
  warships. They lose 5."; the time is `StageForecast.ticks`, left out when
  an older module does not state it). Joining a battle already under way
  (reinforcing a world you defend, or a fight between others) the verdict
  says what your arrival changes: "Joins the battle: your side wins orbit"
  or "…still loses". Sending units away from a world you are defending
  says that they take one parting volley. A stage the fleet never
  reaches says "Not reached"; no troops aboard says "No ground forces
  aboard"; the Hold row gives the time to capture. A **stale** forecast
  (from an old survey) is marked as such under the stages, and a zero
  defence from an old survey reads "No defence known", never 0. The sim's
  summary sentence closes it.
- **Contest, both directions.** A fought-over world gets one contest block
  above everything else in its panel, the same frame for a battle and a
  siege so it never grows when a fight starts. The head is one line: the
  title (`Orbit battle`, `Ground battle`, `Your relief`, `Your blockade`,
  `Occupied`…), a small ring counting down to the next round with "Round
  3", and the hold ring when a hold runs. Then the three steps (Orbit,
  Surface, Capture) on one line: taken, fighting (a half dot that beats),
  running or open.
  - **A battle** (stage 12, `contest.engagement`) is fought in rounds. One
    row puts the sides against each other, yours on the left when you
    fight: name, a PRESS badge when pressing, units against the stage's
    start as pips (struck when lost) or "4/6", the last round's cost
    ("−1"), and "+ lattice" or "+ ground site" for fixed defences. Under it
    one strength bar, each side's share in its colour, the fixed share
    hatched. Then the engine's forecast in one strong line ("You hold orbit
    in about 20 s.", win or loss toned; the last round's cost is read out to
    screen readers). Last, the orders: a two-way **Steady / Press** switch
    ("Press deals 35% more and takes 25% more", from the next round) and,
    as they apply, **Retreat…** (the attacker), **Reinforce…** and **Send
    away…** (the defender at a world of yours). Retreat opens one confirming
    step in place: "Your fleet and the troops aboard fall back to Helios,
    17 s away, taking one parting volley as they go. No muster: they fly at
    once." with Keep fighting and **Retreat**. An onlooker sees the same
    battle and Attack….
  - **A siege** (blockade or hold) keeps its rows: each side's forces,
    one sentence on what happens next, and the actions: Withdraw… and
    Reinforce… for yours, Relieve… for one at your world, Attack… between
    others. After a failed landing the troops wait aboard: "Your landing
    failed; 5 ground forces wait aboard. Landing now wins the surface in
    about 20 s, losing 2 ground forces." with **Land 5** on hold.

  The world's header chips say `ORBIT BATTLE`, `GROUND BATTLE`,
  `YOUR BLOCKADE`, `YOUR HOLD`, `BLOCKADED`, `OCCUPIED`.
- **Incoming.** When a rival fleet comes into sight bound for one of your
  worlds, a plate drops in: "Sovereign 2 fleet inbound", "Helios in 0:37"
  (", your homeworld" when it is), what it carries against what you have there, and
  Reinforce…, Show, Dismiss. When the fleet arrives and the battle begins
  the plate becomes the battle's: "Sovereign 2 attacks · orbit battle",
  "Helios round 1", units on each side against their start, the engine's
  forecast, and Reinforce…, **Show the battle**, Dismiss. It follows the
  fight to the surface and goes when the battle ends or after 20 s. A
  battle that begins at your world with no plate up gets the same plate.
  The advisor names the one thing that can still land in time, in order: a
  reinforcement that lands first, a unit built there, a lattice or ground
  defence level raised there; otherwise "Nothing of yours can reach it or be
  raised there before it lands." During a battle it says how it is going
  ("Rime is under attack, a battle for orbit: you hold orbit in about
  20 s.") with Show the battle.
- **After capture** a world is damaged (orbital defences offline, the rest
  degraded) and settling: a dotted ring on the map and `SETTLING · 1:23` in
  its header (what settling means on hover).
- **Homeworld loss.** Capture or destruction of the original homeworld
  immediately eliminates that player. Their other colonies become neutral.
  The last player holding their homeworld wins by conquest. Threats to your
  homeworld always receive the strongest warning, even with colonies left.
  The defeat plate and result card say “You lost your homeworld” and name
  the attacker and time when known.
- **Raids and assaults.** A raid card shows Raid against Orbital defence on
  one track and what landing does ("Lands: the relay goes dark for 0:40").
  An assault card is the composer's shorthand: what it sends, a compact
  forecast and "Adjust the fleet…" to open the composer.
- **Log.** War events read as the acting side's (the engine's actor),
  coloured by kind and actor, not the sim's tone. Repeats fold: sightings,
  the same unit finishing at the same world, and the alerts about one rival
  fleet fold into one line with a count. A battle is one line when it
  starts ("Orbit battle at Spark: you attack Sovereign 2."), one when a
  stage ends ("You took orbit over Spark.") and one per retreat or
  evacuation; its rounds fold into one quiet line that sums them ("Orbit
  battle at Spark, rounds 1–4: you lost 2, Sovereign 2 lost 4."), and a
  stance change is quiet too. The engine's "Sovereign 1" for the viewer
  reads "you".

## Escalation (`src/ui/Strike.tsx`, `src/lib/strike.ts`)

Strategic strikes are the gravest order in the game, and a destroyed world
never comes back. Everything here is louder, slower to send and more
explicit than war, and every number is still the frame's.

- **The arsenal rack.** A world with an arsenal shows **Strategic arsenal**
  as a rack: one slot per warhead of capacity, filled (`--strike` on its
  soft ground) when ready, a slot filling from the bottom while a warhead is
  built, dashed when empty; "2 of 4 warheads". Under it, the warhead's build
  card (cost, time, Build or Cancel, and the sim's reason: "A warhead is
  already under construction.", "The arsenal is full."), then **Plan a
  strike…** and how many rival worlds are in reach. A world that could hold
  one shows the arsenal row with the sim's gate ("Research Strategic Ordnance
  and develop a working level-three datacenter here.").
- **Interception wherever defence is shown.** A world's panel says
  "Interception 2 warheads per salvo" next to its forces, with "as last
  surveyed" when the figure is old; a lattice, ground-defence or shipyard row
  keeps the sim's sentence on what it intercepts.
- **On a rival world**, the two yields side by side: name, "needs 3 · you
  have 4", the sim's effect sentence, and the sim's reason when it cannot
  go. Destroy's name is in alert.
- **The strike composer** takes the fleet composer's drawer, with a
  white-hot edge (alert, thicker, for destroy). From and At are buttons; At
  is picked on the map. Two yield cards (cripple, destroy) carry "N to get
  through" and the sim's sentence. A warhead stepper "of 4". Then, from the
  `launch_strike` preview: "Lands in 3:06", the forecast as one pip per
  warhead (solid through, struck out stopped) with Launched / Intercepted /
  Landing, and the sim's sentence ("The world and all forces there will be
  destroyed."). A forecast on an old survey's interception draws its
  through-pips open, opens its verdict with "By an old survey," and says in
  amber that the count assumes nothing changed. Choosing destroy adds the
  **permanence** block (alert, hatched top edge): "Destruction is permanent.
  Antares and all forces there would be gone for the rest of the match.
  Nothing could be built, claimed or mined there again, by anyone." Every
  strike says "Every player sees this launch, its target and when it lands,
  the moment it leaves." The launch row stays pinned at the bottom of the
  drawer. The hold is longer than any other (`--hold-strike-ms`, 1.6 s), and
  destroy's is longest (`--hold-destroy-ms`, 2.6 s), its note "This destroys
  the world for good. Salvos cannot be recalled."
- **Salvos in flight** are a point of white heat with a burning tail on an
  arc in the owner's colour, a count on the head, and a turning crosshair on
  the target (it beats when the target is yours). They are drawn over
  fleets and never look like one.
- **A rival salvo at a world of yours** is the heaviest plate after the
  ascension's: alert top edge, hatched, a white-hot mark. "Sovereign 2 launched
  a strategic strike", "Helios in 2:27", what is coming and its
  yield, the sim's sentence for that yield, then Coming / You stop / Would
  land in large mono. Below, every answer the frame offers (raise the
  lattice, build the ground defences, repair, station warships from another
  world), each with its time against the clock ("in time" or "too late"),
  its cost and a button; or "Nothing you can order now finishes before it
  lands." If its defences already stop all of it, it says so and lists
  nothing. Only a newer salvo or its own landing replace it.
  Dismissed, it leaves a **countdown row** at the top of the map (alert,
  "Salvo at Helios · 3 · cripple · 2 land · 2:19"), which reopens it.
- **Your own salvo** is a quiet row in the same place ("Your salvo ·
  Tempest · 3 · destroy · 3:02") and a "Salvo in flight" card in the
  target's panel. A rival salvo at anything else is a log line and its map
  mark.
- **What landed.** Stopped is small and plain: "Your salvo was stopped ·
  Stopped: 2 of 2" and the sim's sentence. Crippled is news: "Your strike
  landed · 2 of 3 stopped", "Tempest crippled", the sim's sentence, with an
  alert edge when it is your world. Destroyed is a real beat: a flash and a
  slow ring of ash on the map, then the plate, larger, in ash, "Tempest is
  gone", for 14 s. The body stays on the map as a ring broken twice, its
  name dimmed; its panel says who destroyed it and when, and what it was.
- **The advisor** names the salvo at you first, in numbers: "Sovereign 2's
  salvo reaches Helios in 2:17. 2 of 3 would get through its defences as
  they stand: raise its interception before it lands."
- **The last salvo** to arrive at a world is public, so its panel shows it
  to everyone: "Last salvo · Sovereign 2's, cripple · 1:40 ago", a pip per
  warhead (white-hot for landed, an open ring for stopped), "2 of 3 landed"
  and the result in a word (Stopped, Crippled the world, Destroyed it,
  Disarmed). Yours has a brass edge; a stopped one of yours adds that what it
  met is now what you know of their interception, and the interception line
  says "as the last salvo met it" when that is where the figure came from.
  The numbers on strike events are the event's (`event.strike`), never a
  parsed sentence, and a log line about a salvo still in flight shows it.
- **Crippled** is a chip in the world's header (white-hot on hostile hatch)
  for as long as any building a cripple strike knocked out is unrepaired.

## Friction (`src/ui/Friction.tsx`, `src/lib/friction.ts`)

- **Incidents** get one card, never more, at the foot of the map column
  (beside the drawer when one is open), never a modal and never a camera
  move. It has the clock in large mono and a draining hairline, "Incident ·
  Helios · Datacenter", the title in serif, the sim's cause, and each answer
  as the sim's effect sentence with its cost and a button named by the sim.
  The default is dashed and marked "if nothing is done", last; the foot
  says "If nobody answers in time, continue operation applies." When an
  agent will answer, the card goes quiet: the agent's share colour on the
  edge, the clock in grey, the agent's note in a band ("The Maintenance
  Overseer will order a controlled shutdown in 2 ticks."), and the effect
  sentences folded into tips. Under 8 ticks the clock turns alert. After,
  one log line says what happened ("Rime: no answer in time. The
  installation will return to service in 36 ticks."); the installation's
  row carries the sim's outage sentence.
- **Cut off.** A world out of your network says so in a dashed block: its
  own stock per material, "Orders here are paid from this stock, not your
  pool." with what it banks a second, what happens to the rest on
  reconnection or capture (on the head's hover), and what it is building. Every cost
  shown for that world (upgrades, repairs, units, warheads, incident
  answers) is checked against that stock, not the pool. A small boxed store
  sits on its rim on the map.

## The ascension

The last run of the game, and the best thing in the interface. It is
public, it reveals its site, and it can be stopped, so it must be legible
from anywhere on screen.

- **Before.** The training card becomes "Begin ascension": what it adds,
  the site the sim chose ("Channels through Eos. Its site becomes public when
  it begins.", the name a link to it), requirements, cost, and a hold-to-send
  Begin button. The complex's row in the world panel always keeps its full
  row and its purpose line.
- **It begins** (either side): the heaviest beat. The map dims for a moment
  around a large plate with a light running along its top edge; the
  Transcendent sigil draws with the fifth tier's strokes breathing in
  `--ascend`; "On Eos" in serif; the sim's own sentence ("Raids against its
  exposed relay launch with strength 52."); and what it means, from frame
  numbers ("If it completes, Sovereign 2 wins the match. It needs 6 min 05 s
  of channelling."). Five iris rings run out from the site and, for the
  rival's, its card opens (the camera stays put), but only when nothing is
  open: a selected world, the fleet composer or the mind stays as it was.
  The drawer closes so the plate has the stage. It stays 15 s.
- **While it runs**, a tracker sits at the top of the map for each side
  ascending: sigil with progress, whose, where, a hairline progress bar
  (dashed when unknown), time left or "progress unknown", and, when
  interrupted, the sim's reason ("Reconnect the site to resume."). The
  advisor says only what can be done about the rival's: "Cut Antares's relay
  and the ascension freezes; take Antares and it is lost. A raid can launch
  now: 35 s, strength 52 against garrison 24." Every option it names is one
  the frame offers (a raid or assault on the site, raids on rival worlds
  that feed its compute), with the sim's reason when it cannot go. What
  stops a sequence is the contract's own description of it.
- **It completes**: your win gets its own beat, the ring and five ripples in
  `--ascend`, a turning dotted halo, the fifth sigil drawn large, "The
  ascension is complete", and the result card after.

## The table: three and four players (`src/ui/Table.tsx`, `src/lib/players.ts`)

A duel looks exactly as it did. Everything below appears only when
`frame.match.players` is above two.

- **Choosing.** The start screen's table (see "The start screen"): a row
  per seat in its colour and mark, named as the game will name it
  ("Sovereign 3"), each with its own personality; × drops one, "+ Add a
  rival" adds one. The list is remembered. Personalities are described in the
  same words everywhere ("Builds for war and takes worlds by force.": at a table
  the sim gives the human no special weight, so the copy does not either).
- **Names.** Players are named by id, as the sim names them. Every plate,
  advisor line, forecast stage, siege block, salvo plate, log row, tooltip
  and result card says whose: "Sovereign 4 takes Ember from Sovereign 2…",
  never "the rival". You are "You" in lists and "your" in sentences.
- **The top bar.** The opponent closest to winning (`frame.rival`) keeps the
  full strip, with its mark and "N known" (a table counts the worlds you know
  of). The others are compact seats: mark, tier sigil with a public run drawn
  in, struck through once defeated. Four
  players fit at 1280. Any seat opens **the table**: a panel over the map,
  one row per player with tier, worlds known, homeworld (a link) or "not
  found", and what they are doing. Below 620 px the personality moves into
  the name's tooltip. A note says worlds are what you know of.
- **The race.** The model panel keeps one path, not four. Your mark and the
  leader's bar in its colour are drawn as in a duel; the others are small
  marks at their positions, with "+N" in the legend. The race is about
  whoever is closest; the rest are context. The objective reads "First to
  Strategic wins, or be the last sovereign standing (2 rivals left)."
- **A crowded map.** A held world wears its holder's colour and mark; an
  opponent's craft is tagged with its owner's mark instead of the word
  RIVAL; a siege between two others leads its tag with the attacker's mark.
  Ripples and arcs take the acting player's colour. A warhead's head stays
  white-hot whoever sent it.
- **Three-party sieges.** The siege block has three forms: yours, against
  you, and between others ("Occupied by Sovereign 4"). The last shows the
  sides as the fight will meet them (the attacker in orbit, the holder on
  the surface, each with mark and name), the ring from the sim's
  `hold_ticks`, and one plain line: who takes the world when the hold runs
  out, or, in a blockade, what a fleet you send fights first. A battle
  between others shows both sides in their own colours. The forecast names who each
  stage is against: orbit is the besieger (or the holder), the surface is
  the holder; on a relief only the besieger, and the surface only during a
  hold. Losses say whose ("Sovereign 4 loses").
- **Defeat.** When a player is defeated a plate says so in its struck mark
  and name: "Sovereign 3 lost their homeworld", who took it and when (or
  that it was destroyed), that its other colonies are neutral now, and who
  remains. "The table" opens the panel. A third party's defeat plate leaves
  by itself after 12 s.
- **Your own defeat.** The browser stops there. The result card says so
  ("You lost your homeworld."), who took it and when, and who plays on:
  "Sovereign 3 and Sovereign 4 play on; Sovereign 3 is closest to winning."
  The sim calls that player the winner; the card does not.
- **Result cards** at a table have the winner's sigil and mark, the kicker,
  title and one story sentence ("Three rivals fell, the last of them
  Sovereign 3 at 24:10."), then the standings: the winner, those still
  standing by the worlds the outcome recorded, then the defeated, last to
  fall first, with "out · 18:02" and a dash for worlds. Time and peak
  throughput close it.
- **The exchange** is small and quiet. It is the player's own, not a place:
  no world hosts it and nothing about it can be taken. A glyph beside the materials in the
  top bar opens a card under them: give and get as two rows of material
  buttons (with stock, and "0/s" where nothing comes in), the rate in the
  sim's numbers ("5 common for 1 rare. A poor rate on purpose: for what you
  cannot make."), a stepper
  kept inside the most you can buy now, "max", what you pay out of what you
  have, the sim's reason when it is closed, and a small brass Trade button:
  a trade is a plain order, one press. The advisor points to it only when
  something you are working towards is short of a material with no income
  of it at all and an offer is open: "The run to Strategic needs 225 more
  rare materials, and none is coming in. The exchange sells it at 5 common
  for 1."
- **Dated knowledge.** Defence on your own worlds is exact; on anyone
  else's it is dated: "Defence orbit 30 surface 2 · seen 2:10 ago", "in
  view", or "Defence unknown". A forecast against unknown defence draws its
  stages as "against unknown" with a faded track and "Losses unknown", and
  steers to a survey (with its time, cost and a button) unless the sim's own
  summary already does.
- **Clocks from durations.** Relay cuts, outages, teardowns, incident
  answers and an agent's answer give their clocks from the sim's duration
  fields ("Back in 36 s", "answers in 12 s").
- **Tone.** An event the sim tags with `actor_id` or `target_id` keeps the
  sim's viewer-relative tone; an older one falls back to its kind and side.

## Hosted matches (`src/sim/remote/`, `src/ui/Lobby.tsx`, `src/ui/Hosted.tsx`)

One person hosts a match on their machine (`starforge-cli host`) and
everyone, the host included, plays by opening its address in a browser. The
server owns the session, the clock and the save; the page polls its seat's
frame and sends orders. Nothing here changes local play.

- **Ways in.** A page the match server served goes straight to the lobby (a
  quick probe of `/match/info` on its own origin, raced against loading the
  wasm, so an ordinary page never waits for it). `?host=127.0.0.1:7777`
  names one, and the start screen has a quiet underlined "Join a hosted
  match" under Continue that takes an address and checks it before going:
  "Nothing answers at 10.0.0.4:7777. Check the address, and that the host's
  server is running." `?local` skips the probe (where Leave goes on a served
  page).
- **The lobby** is the start screen's place and manner: the title, the veil
  over the system (your seat's own system once you have one), a small-caps
  kicker "Hosted match · seed 42 at 127.0.0.1:7777" (no rules named: a
  server started with the short ruleset adds one plain line, "Short rules:
  no agents, research or strikes. First to Strategic wins, or the last one
  standing."; the game's own rules need no words), one italic
  serif line for the situation ("A table of four is set. Take a seat.", "You
  hold the clock. Start when the table is ready.", "This match is already
  under way."), then the table: one hairline row per seat in the colour and
  mark it will wear (you are brass and the star; before joining, the seat
  joining would give you is "Your seat"), the name in serif, and on the
  right "host", "Standard bot", and a presence dot: here (green), away
  (alert, "their browser has not called for a few seconds"), open. An open
  human seat says "a Standard bot if still open at the start". Then one
  action: the name (remembered) and the code when the host set one, and
  **Take a seat**; or **Rejoin as Ada** when this browser held a seat here
  (with "Join as someone new"; the table is then coloured from that seat and
  the line says "The match goes on. Ada's seat is kept for you."); or the
  host's **Start the match** with what it does to open seats; or a slow
  brass dot and "Waiting for Ada to start the match." The honest ends are
  sentences, not errors: full ("If one of them is yours, open this address
  in the browser you joined from"), finished (the host restarts the server;
  this page finds the new table by itself; a held seat can still rejoin to
  read its result), nothing answering (an alert dot, retrying). A name
  already at the table is refused before it is sent: no table shows a name
  twice.
- **Seats and tokens.** The token is kept per server origin in this tab
  (session storage: a reload re-attaches without asking, and two tabs are
  two players) and in this browser (local storage, every seat taken there,
  newest first: offered as Rejoin, never taken by itself). Rejoin offers
  only a seat the table still shows under the same name, and one that has
  gone quiet before one that is here (that player is likely in another
  tab). A token the server no longer knows (a restart) is forgotten, and
  the page lands in the new lobby by itself and says so once: "The host no
  longer knows this seat: the match was restarted." (the lobby's own line
  then says whether there is a seat to take).
- **The clock** is the host's. The host's speed control is the ordinary one
  with a small brass "host" tag, and its tips say "for everyone". Every
  other seat sees the host's speed read-only ("▶ 4× · Ada") or, paused, a
  brass chip "Paused by Ada"; Space and 1/2/4 there say "Ada sets the speed
  and the pause." An order while paused is refused before it is sent, in
  the same words. Below 1366 px the chip drops the name ("▶ 4×", "Paused")
  and keeps it in the tip; the table top bar drops the wordmark and the
  "bound" note first, so four seats and the host's controls fit at 1280.
- **Between frames** the page draws time from the host's rate and the moment
  the newest tick was first seen (`RemoteClock`), so fleets and countdowns
  move smoothly at 4 Hz polling. It runs at most 1.25 ticks past the newest
  frame, never backwards while the match runs, and freezes where it is when
  the host pauses.
- **Orders and previews.** Orders go at once and read as sent; a refusal
  comes back as the usual toast. Previews answer from the last frame's reply
  while the newer one is fetched, so nothing flickers per poll; the very
  first ask for an order says "Asking the host…" for a moment.
- **The link.** Two failed polls in a row put a banner at the top of the map
  column (alert edge): "Connection to the host lost. Your seat is kept, and
  the match goes on at the host. Retrying in 4 s"; retries back off from
  half a second to five. Recovery says "Back with the host. Your seat was
  kept." for a moment and goes.
- **At the table** a human who has gone quiet carries an "away" tag (alert,
  hollow dot) beside their name in the top bar's strip and the table, and
  their chip is dashed. Humans are named by their joined names (the frame's
  `Player.name`) and labelled "player" where bots show their personality;
  sentences about a person say "their", about a sovereign the sim plays
  "its".
- **Out while the others play on.** Your defeat brings your result card at
  once; its button is **Keep watching**, and it says the others play on, you
  watch through what your sensors still see, and the card comes back with
  the final result. The top bar's speed is replaced by a dashed "Out ·
  watching" chip that reopens it. Once the table is decided (the server
  says finished; locally, one sovereign left or a model at the winning
  tier) the card is the final
  result, with your fall as its story: "Sovereign 3 is the last sovereign
  standing. Sovereign 3 took your homeworld, Helios, at 14:22. Grace was out
  too." The engine's own outcome for a defeated seat names the leader as
  its winner while the match runs; the card calls that one "closest".
- **The end.** The result card has no "new match": "To play again, Ada
  restarts the server: this page finds the new table by itself." with
  **Look at the system** and **Leave**. Leave (also the menu button) keeps
  the seat.
- **No local control.** No dev panel, no step, no fixtures, no save or
  continue in a hosted match. A hosted fixture (`?state=hs-...`, dev only)
  keeps the dev panel: the engine's match table runs in the page (the
  in-page host), and the panel's knobs hold a seat connected or
  disconnected, or drop the link for a while.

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
- The log reads each side's and each agent's acts as theirs: a teal mark for
  the rival (at a table, the actor's own mark in its colour), and an agent's short name in its share colour before its act
  ("OVERSEER Ordered repairs to the datacenter at Scoria."), in the sim's
  words. Repeated sightings of rival expeditions fold into one line
  ("Rival expeditions sighted ×5 since 3:12"); first contact, anything on
  your worlds, a located raid target and a newly sighted colony never fold.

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
| Use the tier sigil wherever a tier is shown, for either side | Draw tier as pips in one place and a sigil in another |
| Keep `--ascend` for the ascension | Use the ascension's light for any other emphasis |
| Show a shed load where it would sit, dashed | Hide a paused project or a suspended agent from the dial |
| Mark a forecast from an old survey as stale, and say "No defence known" | Show 0 defence for a world you have not seen lately |
| Put a fight on hold-to-send, and a move between your own worlds on a plain button | Make every fleet order a hold, or any fight a click |
| Hold a strike longer than any fight, and a destroying strike longest | Give a warhead the same hold as a raid |
| Say destruction is permanent wherever destroy is chosen | Let "destroy" read as a stronger cripple |
| Draw a salvo as a white-hot point with a tail | Draw a salvo with a fleet's glyph or in plain owner colour |
| Draw a forecast on an old survey as a guess (open pips, "By an old survey") | Promise "2 of 2 get through" on an interception you have not seen lately |
| Keep one incident card, at the foot of the map, with its clock | Open a modal or move the camera for an incident |
| Mark the default answer and say it applies if nothing is done | Hide what happens when the clock runs out |
| Check a cut-off world's costs against its own stock | Show a cut-off world's costs against the empire's pool |
| Give every player a mark and a name as well as a colour | Tell players apart by colour alone |
| Name players by id at a table ("Sovereign 3") | Say "the rival" when there are three |
| Date what you know of others' defence ("seen 2:10 ago") | Show a rival's defence as if it were current |
| Keep the exchange quiet, and point to it only for a material with no income | Advertise the exchange whenever a cost is short |
| Keep the camera where the player put it; centre a world only when asked | Fly or zoom the map because something was selected |
| Show the planet in its card, from one shared portrait | Open a new WebGL context for every card |
| Put the mine's three materials on its row, each with what it would bring in | Hide the material choice behind a menu or another world |
| Say what a teardown gives back, in the row, before it happens | Recycle on one click, or behind a modal |
| Say whose clock it is ("Paused by Ada") wherever a guest would look for the pause | Show a guest a pause button that does nothing |
| Keep a player's seat through a lost link, and say so | Drop a player to the lobby because the network blinked |
| Say "the host restarts the server" for another match | Offer "new match" in a session the page does not own |
| Point a material shortage at its fix: a mine to switch (one click), the exchange, a world that yields it | Leave a player opening every world to find rare |
| Say "lost their homeworld" | Mention a capital, a collapse or a relocation anywhere |
| Offer one game, "New game", and say rules in plain words only where they differ ("Short rules: no strikes", read from the engine's rules) | Name a mode ("skirmish", "full match", "opening") anywhere a player reads |
| Keep locked agents, research and later families quiet until something in them can be done | Show a newcomer every locked feature with its reason in the first minute |
| Let the table empty to You alone, and fold away what only answers another player | Call it "solo mode", or leave a rival's empty plate, standings or a "vs" in a game played alone |

## Development and tests

There is one game, the engine's. The page runs `web/public/starforge.wasm`
(and, hosted, a match server running the same Rust); there is no other sim.
Every rule number the copy states comes from the engine's `rules` (fetched
once per game mode), and the guide's calculators ask its forecasts.

- **`make wasm`** at the repo root builds the module into `web/public/`.
  Without it a dev build shows the same "could not start" notice a release
  does, with one line telling a developer to run `make wasm`.
- **`make fixtures`** (after `make wasm`) writes `web/fixtures/*.json`: game
  states saved by the same build, and the nine hosted ones (`hs-...`) as
  saved match tables with the seat and token the page plays.
- **`npm test`** needs both. A missing module or fixture fails with one
  sentence saying which `make` target to run. Tests play the engine for
  real (`src/test/engine.ts`) or load a fixture (`src/test/fixtures.ts`).
- **`?state=<name>`** (dev build only) opens a fixture; the dev panel
  (backtick) lists them all. An `hs-...` name loads the saved table into
  the page's module and plays it through the in-page host
  (`src/dev/pageHost.ts`): protocol v1 answered by the module's `table_*`
  operations, on a 25 ms clock. Each human seat has its own view; the bots
  play on after the humans are out.
- **A release** (`npm run build:release`) has no fixtures, no fixture lists,
  no in-page host and no dev panel data: all of it is reached only through
  dev-build dynamic imports.
