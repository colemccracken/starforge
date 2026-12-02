# Proposal: distinct worlds, a rival, and a bot to play against

Status: proposal, not built. Written 2026-12-01.

## The problem

The opening slice proves the compute economy is fun for one player. It does
not yet show what happens when two players share a system, and today the
answer would be "two solo games side by side":

- Every world is three low/medium/high dials and two flags. Every world takes
  the same three buildings. Body kind is mostly a look.
- The three materials are interchangeable costs. No world is the only source
  of anything.
- Each player's three nearest worlds are guaranteed good and safe, so nobody
  needs to go anywhere contested.
- You cannot see, read or affect a rival short of full invasion.

## Goal of this slice

A 15 to 20 minute match, one human against one bot, in one star system,
where by the end the player can say which worlds they fought over and why,
and where either win path (conquest or the model) was a live threat.

Success means a playtester makes at least three decisions that depend on
what the rival is doing.

## 1. Worlds with roles

Body kind decides what a world is for. Traits still vary within a kind, but
the kind sets the ceiling and a rule of its own.

| Kind | Role | Rule of its own |
| --- | --- | --- |
| Habitable planet | Balanced core world | Only kind that reaches level 5 in every family |
| Gas giant | Volatiles | The only large volatiles source; no surface, so no datacenter |
| Asteroid cluster | Rare materials | The only large rare source; small, cheap to claim, easy to raid |
| Volcanic world | Energy | Highest energy ceiling; always hazardous, so wear is constant |
| Ice world | Compute | Datacenters get a capacity bonus (free cooling); poor energy |
| Barren world | Bulk common materials | Cheap, plentiful, unremarkable; the filler |
| Moon | Outpost | Half claim cost, half the level cap; inherits its parent's position, so it is a forward base |

Materials stop being interchangeable: energy producers lean on volatiles,
datacenters on rare materials, everything on common. A player with no gas
giant or no asteroid cluster has a real shortage to solve.

Each system also gets one or two **singular sites**, drawn from a short
list, each on one world only. Starting list:

- **Dormant array**: a pre-built level 3 datacenter, held by a remnant.
- **Deep vein**: triple rare output.
- **Tidal furnace**: energy output swings with orbital position.

## 2. A contested middle

Generation changes from "scatter 12 to 14 bodies" to a layout with intent:

- Each home gets two safe neighbours (one energy-leaning, one
  material-leaning), as now.
- Homes sit on opposite sides of the star at the start.
- The best worlds and every singular site are placed on orbits between the
  homes or held by remnants.
- At least one resource role (volatiles or rare) is missing from each
  player's safe neighbourhood, and the nearest source is nearer the middle.

Remnant worlds become claimable after a pacification expedition (the engine
already has this; the opening ruleset switches it off).

## 3. Orbits as geography

Worlds already move, and travel time is already computed from distance at
launch. This slice makes that readable and strategic:

- The world panel shows travel time now and the best time in the next few
  minutes ("23 s now, 14 s in 2 min").
- Inner worlds lap outer ones, so who your neighbours are changes during a
  match. A rival who is far away at minute two is close at minute nine.
- The map can show a faint reach ring from a selected origin.

No new sim rules are needed, only frame fields and UI.

## 4. Relays you can cut

The cheap, readable attack that is not conquest.

- A **raid** expedition targets one enemy world's relay uplink. On arrival
  the relay goes offline for a fixed time (or until repaired).
- A disconnected world keeps running locally but leaves the owner's pooled
  compute. If that drops throughput below a training run's reservation, the
  run stalls. The stall rule already exists.
- Defence is a relay level (harder to knock out, faster to restore) and a
  simple garrison value on the world.
- Raids cost materials and travel time, and the transit is visible once it
  enters the target's sensor range.
- You can only raid a world you have surveyed.

The engine has `SetRelayStatus`, assault transits and strategic strikes.
This needs a narrower, cheaper command than assault and a pass to make all
three work with orbits and pooled compute. I have not verified how complete
the existing military code is.

## 5. Visibility and visible ascension

- A world owned by a rival shows the rival's colour and ring once you have
  surveyed it or it is within sensor range of a world you own.
- Rival transits are visible inside your sensor range.
- Starting a training run is announced to every player, with the target
  tier. Progress is visible on the rival's homeworld if you have surveyed it.
- The top bar gains a small rival strip: model tier, worlds held, and
  whether a run is in progress.

Training in the open is what makes the two win paths collide: going for the
model invites a raid, and raiding costs materials you could have built with.

## 6. Win conditions for the slice

- **Model**: first to tier 3 (two training runs). Tier 3 needs more
  throughput and more worlds than one safe neighbourhood can supply.
- **Conquest**: take the rival's homeworld command nexus by assault.
- No collapse countdown, research or agents in this slice.

## 7. The bot

A simple, deterministic scripted opponent, living in the Rust core so the
CLI and the browser use the same one.

- **Interface**: each tick it is handed its own fog-of-war frame and returns
  zero or more ordinary commands. It gets no hidden information and no
  discounts.
- **Behaviour**: a priority list, evaluated top to bottom.
  1. Repair anything offline.
  2. If a training run can start, start it.
  3. Fix the limiter: upgrade energy or capacity, whichever is lower.
  4. Claim the best surveyed world it can afford.
  5. Survey the nearest unsurveyed world.
  6. If the human has a run in progress and a raid is affordable, raid the
     relay of their largest contributor among worlds it has surveyed.
  7. Otherwise upgrade mining.
- **One bot to start**: a single balanced personality, tuned to be easy
  (slow to react, never raids before the player has a second world).
  Other personalities and difficulty levels can come later as reweightings
  of the same list.
- **Determinism**: its only randomness comes from the match seed, so a
  match replays exactly.
- **Headless play**: `starforge-cli` can run bot against bot for N seeds and
  print who won, when, and by which path. That is the balance harness:
  if one starting side or one win path takes 90% of seeds, the numbers are
  wrong.

## Build order

1. World roles and material coupling, single player, checked in the CLI.
2. Two-player generation with the contested middle.
3. The bot, and bot-against-bot runs in the CLI.
4. Rival visibility in the frame and the browser.
5. Raids and relay cuts.
6. Assault on a homeworld and the two win conditions.
7. Launch-window readouts.

Steps 1 to 3 need no front-end work and give a playable CLI match.

## Out of scope

Agents, research, more than two players, human-against-human networking,
planetary destruction, and the collapse countdown.

## Decisions (2026-12-01)

- Match length for the playtest: 15 to 20 minutes.
- Raids require a prior survey of the target world.
- Start with one balanced bot; evolve it later.
- The bot should be easy: a first-time player should beat it.
