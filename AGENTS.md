# AGENTS.md

This repository is a Rust workspace. Prefer the repo scripts and `make` targets
below instead of ad hoc worktree commands.

## Development Commands

```bash
make bootstrap                     # Fetch deps, refresh metadata, set up target/
make check                         # cargo check --workspace
make lint                          # cargo clippy --workspace --all-targets -- -D warnings
make test                          # cargo test --workspace
make fmt                           # cargo fmt --all
make validate                      # fmt check + lint + test
make wasm-module                   # Package the engine under target/
make fixtures                      # Generate browser saves and index under web/fixtures/
make wasm-smoke                    # Play ABI campaigns, check the frame budget and all fixture saves
cargo run -p starforge-cli -- help
```

Cargo aliases are also available through `.cargo/config.toml`:
`cargo check-all`, `cargo fmt-check`, `cargo lint`, `cargo test-all`.

## Worktrees

```bash
make worktree-new ARGS="<short-name> [path]"
make worktree-remove ARGS="<path-or-branch>"
```

- `make worktree-new` creates `codex/<short-name>` from `origin/main` and runs
  `make bootstrap` in the new worktree by default.
- `make bootstrap` will reuse the `main` worktree's `target/` directory when it
  can, so Rust builds do not need to start from a cold cache in every worktree.
- `make worktree-remove` removes a side worktree and deletes its local branch
  only when that branch is already merged into `main`.

## Landing Work on `main`

Work lands by rebasing the branch onto `main`, fast-forwarding `main`, and
pushing. No merge commits and no pull requests.

1. Keep one dedicated worktree on `main`.
2. Create side worktrees with `make worktree-new ARGS="<short-name>"`.
3. Build, test, and commit on `codex/...` branches. Run `make validate`
   before landing.
4. Rebase the branch onto `origin/main`:
   `git fetch origin && git rebase origin/main`.
5. Fast-forward `main` to the branch, from the `main` worktree:
   `git merge --ff-only codex/<short-name>`.
6. Push `main`: `git push origin main`.
7. Remove the side worktree with `make worktree-remove ARGS="codex/<short-name>"`
   when the branch is finished, or keep working on it and repeat from step 3.

## Browser opening

`make wasm` builds the offline release module into `web/public/starforge.wasm`.
The browser game lives in `web/` (Vite, TypeScript, Preact). After `make wasm`:

```bash
cd web && npm install && npm run dev      # working copy, hot reload: http://localhost:5174
cd web && npm run build:stable && npm run serve:stable   # frozen playtest build: http://localhost:5173
npm run typecheck && npm test && npm run build
```

`web/src/sim/contract.ts` is the boundary between the simulation and the UI; change
it first, then both sides. `web/DESIGN.md` is the design language. Opening balance
lives in `content/ruleset.opening.yaml`; rerun `make wasm` after changing it.

`make wasm-smoke` checks the ABI and plays the opening, model victory, relay raid and conquest scripts in Node. It uses the packaged module under `target/`. Only `make wasm` publishes to `web/public/`.
The late four-seat full-game smoke prints the UTF-8 JSON frame size. Its budget is
96 KiB (98,304 bytes). If it is exceeded, move data that stays fixed within a
match into a separate operation before raising the budget.

### Rules, forecasts and development fixtures

These raw `sf_call` queries accept a mode and work before or during play.
They leave the current save and event cursor intact.

```json
{"op":"rules","mode":"full"}
{"op":"forecast_battle","mode":"full","attacker":{"ships":7,"troops":5,"military":2,"coordinator_tier":2,"stance":"press"},"world":{"ships":5,"troops":4,"lattice":2,"ground_site":1,"military":0,"coordinator_tier":null,"stance":"steady","cut_off":false}}
{"op":"forecast_strike","mode":"full","warheads":4,"yield":"destroy","world":{"lattice":2,"ground_site":1,"ships":0,"blockaded":false}}
```

Read `rules.tiers` for training gates and `rules.unlocks` for the tech tree.
Each catalog entry has a stable `id`, `kind`, minimum model `tier`,
prerequisite IDs in `requires`, and `solo` availability. Installation prices
and ticks are per upgrade at standard build capacity. Read each entry in
`levels` by `level`. First builds start at the minimum tier. The four levels
match Foundation, Analytical, Strategic and Transcendent. World caps still apply.
Each research project has its own `id`, `track`, `level`, `bonuses` and `gain`.
A research ID in `requires` stands for any project at that level in the same
track. The live track reports its combined `effect`, the IDs of `completed`
projects and all unfinished `options` with their costs and blockers.
`train_N` reaches tier N. Other sections describe travel,
production, battles, raids, strikes, sensors, mining, recycling and bots.
Materials use the same `common`, `volatiles`, and `rare` fields as a frame.

Both calculators return `{ok:true,forecast:...}` or `{ok:false,code,message}`.
Set each side’s `military_projects` to the IDs of completed Military projects,
such as `["military_2", "troop_drills", "ship_assembly"]`. Include at least one
project per level from Analytical through the highest purchased level.
The legacy `military` and `military_alternatives` fields still work when
`military_projects` is absent. Set `world.homeworld` to false for a colony or true for the
defender’s original homeworld. Omission preserves older forecasts with a hold.
A winning landing returns `capture` for a colony and `occupation` for a homeworld.
Only Swarm Tactics shortens homeworld occupations. For strikes use
`"payload_fabrication":true` for the extra storage and faster production. `ground_site` is the military works level.
A lattice is absent at 0 and starts at 2.
A battle forecast reports defended stages in order, with starting strengths,
fixed defences, casualties, elapsed rounds and ticks, survivors, and the serial
production bill. The selected stances apply at the first defended stage. A
subsequent landing starts steady. A strike forecast gives the number stopped
at impact, landed, and needed to cripple or destroy, plus the arsenal bill.
One salvo must fit at one launch site.

Run `make fixtures` alongside a browser engine build. The generated
`web/fixtures/index.json` array lists each preset's name, group, label, note,
mode, rivals, focus body ID and tick. Fetch `<name>.json` and pass its
`snapshot` string directly to `table_load` for entries with `kind: "table"` or
`load` for single-player entries. Match the module and fixtures from the
same build. The generator verifies each loaded frame and steps it 30 ticks.
For a separate output directory, run
`node crates/starforge-wasm/fixtures.mjs <module.wasm> <out-dir>`.
Smoke generates a separate set under `target/smoke-fixtures/`.

The CLI uses the same simulation. From the repository root, create a fresh snapshot
and inspect the available actions with the following commands.

```bash
cargo build -p starforge-cli
cli=target/debug/starforge-cli
session=opening.json
"$cli" scenario-run --ruleset content/ruleset.opening.yaml --scenario scenarios/opening.yaml -s "$session"
"$cli" frame -s "$session" -p 1                 # add --json for the browser Frame
"$cli" survey -s "$session" -p 1 --target 4
"$cli" step -s "$session" --ticks 5
"$cli" claim -s "$session" -p 1 --target 4
"$cli" step -s "$session" --ticks 33
"$cli" upgrade -s "$session" -p 1 --body 4 --infra datacenter
"$cli" step -s "$session" --ticks 20
"$cli" upgrade -s "$session" -p 1 --body 4 --infra energy_producer
"$cli" step -s "$session" --ticks 20
"$cli" start-training -s "$session" -p 1
"$cli" step -s "$session" --ticks 60
"$cli" frame -s "$session" -p 1
```

For damaged infrastructure use `repair -s "$session" -p 1 --body 1 --infra datacenter`.
`frame --events-from INDEX` reads events starting at the previous frame's
`next_event_index`. Session files also work with the headless status, map, events,
save and load commands.

## Headless skirmish

All CLI `--seed` arguments, the start screen, `?seed=`, `new_game` and
`table_create` accept either a numeric seed or a system name. For example,
`Vaelora` selects seed `482913`. Resolve either without changing a session
with `{"op":"resolve_seed","input":"Vaelora"}`. The response's `system`
contains `name`, decimal string `seed` and `spectral_class`. Pass large seeds
as strings to preserve all 64 bits. The same identity is available on
`new_game`, `load` and hosted `MatchInfo`. Opening checks remain available
in `map-parity` and stay out of player-facing screens.

From the repository root, start a fresh session against player 2 or run the
balance harness over consecutive seeds.

```bash
cargo build -p starforge-cli
cli=target/debug/starforge-cli
"$cli" skirmish -s skirmish.json --seed 42
"$cli" frame -s skirmish.json -p 1 --json
"$cli" step -s skirmish.json --ticks 18
"$cli" bot-match --seed 0 --seeds 50 --p1 standard --p2 easy --idle-side 1
"$cli" bot-match --seed 42 --p1 standard --p2 easy --trace
```

To inspect the opening parity report or check a range of seeds without creating sessions, use the release CLI.

```bash
cargo build --release -p starforge-cli
target/release/starforge-cli map-parity --mode full --players 2 --seed 11
target/release/starforge-cli map-parity --mode skirmish --players 4 --seed 0 --seeds 10000
```

Use `--json` for one report per line. New reports give the star type in
`star.kind` and the inclusive radial limits in `star.habitable_inner` and
`star.habitable_outer`. Older saves omit `star`. Each new report includes `spacing`
(0 compact to 100 frontier), `planet_focus`, `home_moons` and `orbit_speed_percent`
(50, 75, 100, 125 or 150). These are independent draws shared by the whole table.
The engine applies the speed to periods around the star before checking parity.
Older reports with three settings default to 100% orbital speed. Earlier
archetype labels are preserved. A sweep counts combinations, stars and speeds and breaks down each planet focus
by moons per home. `seat_ticks` gives each seat's longest trip
over departures at ticks 0 through 240. `max_gap` compares seats at the same
departure tick. Solo compares both starts of the corresponding duel. The
report lives on `scenario.parity` and travels with a save. The browser gets it
on `new_game`, `load` and lobby `MatchInfo`. Gameplay frames omit it. The
tutorial and older saves can omit it too.

Player 1 uses the opening commands. Every step also advances the bot. A surveyed
remnant can be cleared with `pacify -s skirmish.json -p 1 --origin 1 --destination ID`.
Claim after arrival. From Analytical, survey a rival colony and use `raid -s skirmish.json -p 1 --target ID`
to cut its uplink. The built-in uplink returns automatically when the cut expires. A raid must beat the orbital defence. A blockade
lasts until the attacker withdraws or a relief fleet wins orbit.
Military works provide fixed surface defence from Foundation. Train local
ground forces there with `build-unit`. At Analytical, build a shipyard ring
and warships to escort troops. Solar arrays, compute platforms and defence
lattices also start at Analytical. `send-fleet --origin ID --target ID --ships N --troops N`
reinforces a friendly world or attacks a surveyed rival. Use the besieged world's ID
as the origin to withdraw some blockading forces. During a defended invasion,
`set-stance --body ID --stance press` changes the next volley and
`retreat --body ID` takes the attacking fleet back to its nearest world under parting fire.
Rounds are five ticks apart. The owner keeps the relay until orbit falls. Troops land
automatically after winning orbit. After a repelled landing, bring reinforcements and
use `land --body ID` to send the next wave. `assault --target ID` selects a fleet.
Use `preview --command '{"type":"assault","target":2}'` with the session and player flags
to inspect the forecast. A successful landing captures a colony immediately.
On the defender’s original homeworld it starts an 80-tick occupation (40 with
Swarm Tactics). Recovery lasts 90 ticks after capture. Losing the original
homeworld by capture or destruction immediately eliminates its owner.
Their other colonies become neutral. The last player holding their homeworld wins by conquest.
Start a game with `skirmish --rival aggressor` or the ABI's `rival` field. For a complete
seed-42 conquest replay, build the release CLI and run `bash crates/starforge-cli/conquest.sh`. Pass a fresh save path and `full` to replay it in full mode.
Use `--p1 aggressor --p2 standard` to exercise military play. The
harness reports games still in progress at tick 3,600 in skirmish or 4,800 in full as unfinished. It logs intervals over 40 ticks and the three longest for the chosen side. Use `new_game` with `"mode":"skirmish"` in the browser ABI. An omitted mode starts the opening.

## Compute, agents and ascension

Start a longer match with `skirmish --mode full -s full.json --seed 42`.
Both competitive modes offer Economy research in Foundation. Agents and
the other research tracks open at Analytical. The JSON
frame lists roles, tracks, costs, sites and blockers. Commands use the same
rules in the CLI and browser. For example:

```bash
cli=target/release/starforge-cli
"$cli" deploy-agent -s full.json -p 1 --agent economic_optimizer
"$cli" start-research -s full.json -p 1 --track inference --technology solar_tracking
"$cli" start-research -s full.json -p 1 --track inference --technology optimizer_cache
"$cli" cancel-research -s full.json -p 1 --technology optimizer_cache
"$cli" retire-agent -s full.json -p 1 --agent economic_optimizer
"$cli" upgrade -s full.json -p 1 --body 1 --infra ascension_complex
"$cli" start-training -s full.json -p 1
"$cli" cancel-training -s full.json -p 1
"$cli" bot-match --mode full --p1 standard --p2 research-first --seeds 50
```

After upkeep, training reserves compute first, followed by agents in deployment
order and research projects in start order. Distinct projects can run in
parallel within a track and across tracks. Each needs its own free throughput
and setup materials to start.
The tracks are `economy`, `training`, `inference`, `defense` and `military`.
Solo games omit Military. Economy starts at level 1 and the others start at
level 2. Full has one Foundation project and four per track in each later age.
Complete any one project to unlock the following level in its track once
your model reaches that tier. You can still research every remaining project,
including all level 4 projects across tracks. Benefits stack.
Pass the `technology` ID from an entry in `options` to `start_research`.
Omit it to select the project shown in `next`, which skips projects already
in progress. A project that loses throughput pauses and keeps its progress.
Use `cancel-research --technology ID` to abandon a specific project from
`research.projects`. Use `cancel-research --track TRACK` when a track has
exactly one project in progress. Omit both selectors only if there is a single
project across all tracks. Paused projects count toward these totals.
Cancelled work loses its progress and setup materials.

In full mode the fourth run channels through a working ascension complex and
wins at tier five. Raids can hit the uplink on any surveyed rival world.
Harness comparisons also
accept `training-only`, `no-agents`, `no-research` and `agents-first`. Use `make wasm-smoke` to test the
packaged module under `target/` without publishing the live browser asset.

## Waiting orders

An upgrade or research option with `queueable: true` can wait for its
materials or free throughput. Queue the exact
next installation level or an unlocked project ID. The engine spends nothing
until work starts. Each tick checks your orders oldest first and skips orders
that still cannot start. A ready order submitted to the queue starts immediately.
The private `frame.queue` list is omitted when empty and survives save/load.

```bash
"$cli" queue -s full.json -p 1 --order '{"type":"upgrade","body":4,"infra":"datacenter","level":2}'
"$cli" queue -s full.json -p 1 --order '{"type":"research","track":"economy","technology":"economy_1"}'
```

Repeat with `--cancel` to remove a waiting order. Browser commands use
`{"type":"queue","order":...}` and `{"type":"cancel_queued","order":...}`
with the same order object. Cancellation never affects work already in progress.

## Mining and recycling

Every mine starts on its best material, with common winning a tie. Use `set-mining --body ID --material rare`
with the session and player flags to switch. Retooling normally pauses output for
ten ticks. Another switch restarts the timer. Rapid Retooling removes the delay. A newly built mine produces immediately. The JSON frame includes
each surveyed world's yields and all three income quotes for each owned mine.

Use `recycle --body ID --infra FAMILY` to dismantle an installation. The
frame quotes its refund and teardown time. The base return is 50% after five ticks.
Closed-Loop Fabrication returns 90% after one tick. Teardown frees the site
or berth and returns materials locally, entering the pool if connected. A siege suspends a teardown in progress.

## Strategic strikes and local orders

Both competitive modes have incidents from wear and combat damage. A disconnected colony
banks extraction and pays for construction and units locally.
Use `frame --json` to read its local balance and each incident's response IDs.
In competitive full mode, research `military` at Analytical and again at
Strategic to unlock Strategic Ordnance. Build a `strategic_arsenal` on a
world with a working level-three datacenter. The arsenal starts at level 3.
A destructive salvo also requires any level 4 Military project.

```bash
"$cli" build-warhead -s full.json -p 1 --body 1
"$cli" preview -s full.json -p 1 --command '{"type":"launch_strike","origin":1,"target":2,"warheads":3,"yield":"cripple"}'
"$cli" launch-strike -s full.json -p 1 --origin 1 --target 2 --warheads 3 --yield cripple
"$cli" set-mining -s full.json -p 1 --body 1 --material rare
"$cli" respond-incident -s full.json -p 1 --incident 1 --response shutdown
```

Build warheads individually and wait for completion. Each launch is public.
Interception is checked on arrival. Use `make wasm-smoke` for the strike and local production playthroughs alongside the opening, model and military checks.

## Three- and four-seat matches

Pass one to three opponents to either competitive mode. Body IDs and player IDs
are independent. Read the viewing seat from `frame.you` and ownership from
`owner_id`. A defeated seat closes while surviving sovereigns keep playing.
The exchange amount is the quantity received. The exchange unlocks at Analytical. Each
unit costs five of the material offered, or three with Automated Market Making. Trade uses the connected pool, or the richest colony’s local stores
when every surviving relay is cut.

```bash
cli=target/release/starforge-cli
"$cli" skirmish --mode full --seed 42 --rivals easy,standard,aggressor -s four.json
"$cli" frame -s four.json -p 1
"$cli" exchange -s four.json -p 1 --give common --get volatiles --amount 20
"$cli" bot-match --mode full --players standard,easy,standard,aggressor --seeds 60
```

The browser accepts `rivals: ["easy", "standard", "aggressor"]`. The harness
stops at 3,600 ticks in skirmish and 4,800 in full. Use `make wasm-smoke` for
the packaged playthroughs, including elimination on the loss of a homeworld with colonies still standing.

## Hosting a browser match

From the repository root, start a local lobby or share a LAN lobby with other browsers.

```bash
make host ARGS="--seed 42 --humans 2 --port 7777"
make host ARGS="--mode full --seed 42 --humans 2 --bots standard,aggressor --port 7777 --lan --web web/dist"
make host-smoke
```

The host serves an existing web build from `web/dist` by default. The build must support
the hosted protocol. The startup block prints the local URL and, for LAN games,
the address and join code to share. The first person to join controls the clock.
Start fills empty human seats with Standard bots. A seat token reconnects the same
player after a reload, including after defeat. Polling stops counting as connected
after six seconds. The clock continues if the host disconnects. Only the returning
host can pause, resume or change speed. Ctrl-C ends the match and discards its tokens.

`make host-smoke` needs loopback sockets. It starts the release CLI on a kernel-assigned
port with a temporary web root, joins two scripted humans, issues surveys, checks their
private events and frames, checks clock and pause, and stops the server.

### Driving the same table inside the browser module

The raw `sf_call` ABI owns a separate hosted table beside the offline game.
`table_create` and `table_load` replace only the hosted table. The example
below uses `sf` for the page's JSON ABI adapter. `info` is the complete public
v1 MatchInfo. `token` is the 64-character string returned by join.

```js
sf({op:"table_create",mode:"skirmish",seed:42,seats:["human","human"],code:"c0ffee42"}) // {ok:true}
sf({op:"table_info"})                                      // {status:200,body:info}
const {body:{token}} = sf({op:"table_join",body:{name:"Ada",code:"c0ffee42"}}) // {status:200,body:{ok:true,token,seat:1,host:true}}
sf({op:"table_control",body:{token,action:"start"}})       // {status:200,body:{ok:true,info}}
sf({op:"table_call",body:{token,request:{op:"frame",events_from:0}}}) // {status:200,body:{ok:true,frame,info}}
sf({op:"table_advance",ms:1000})                           // {ok:true,tick:1} at speed 1
const {snapshot} = sf({op:"table_save"})                   // {ok:true,snapshot}
sf({op:"table_load",snapshot})                             // {ok:true}
sf({op:"table_dev_set_connected",seat:1,connected:false})  // {ok:true}
sf({op:"table_dev_outage",ms:8000,after_ms:1500})          // {ok:true}
```

Use two to four seats, including at least two humans with a human in seat one.
Supply `human`, `easy`, `standard` or `aggressor` per seat. Omit `code` for an open
lobby. Browser tokens are deterministic from the match seed and seat number,
public and non-secret. The CLI host still generates random credentials.

Pass POST payloads unchanged as `body`. Use the returned `status` and `body`
for the fetch Response. For example, a guest pause returns
`{status:403,body:{ok:false,code:"not_host",message:"Only the host seat can control the clock."}}`.
Management operations return ordinary ABI success or error envelopes.

Run one driver for the table. Sample `Math.floor(performance.now())` about every
25 ms and send the elapsed whole milliseconds to `table_advance`. Reset the
sample baseline on create/load. Advance through lobbies, pauses and outages so
connections and the simulated link age normally. Pass a late wake in one call.
Running matches take at most three due ticks per wake and discard excess debt.
Calls and polls observe the table at its current virtual time. Collecting a frame
never advances the clock. Speeds 1, 2 and 4 correspond to 1000, 500 and 250 ms per tick.

`table_dev_set_connected` accepts true, false or null for a one-based seat.
Null restores the six-second polling timeout. During the scheduled outage the
four protocol operations return `{ok:false,code:"offline",message:"Failed to fetch"}`.
Reject the simulated fetch with `TypeError("Failed to fetch")`. The clock and
save/load continue to work. An outage starts immediately when `after_ms` is
omitted and ends at the first millisecond outside its duration.

Hosted fixtures carry `kind: "table"`, the whole table in `snapshot`, and the
page's `seat` and `token`. Load the string unchanged, then reconnect or poll
with that token. `hs-code` and `hs-full` use null for both fields and open the
join flow. Their checks poll Ada's existing seat. For `hs-code` the join code
is `c0ffee42`. The generator verifies the loaded state, each page's frame and
30 ticks of continuation on a disposable copy. It starts lobbies, resumes paused
matches and checks that finished matches remain frozen. The defeated and result
fixtures replay legal orders from a fresh lobby.

## Deploying the browser game

The Starforge Vercel project tracks this repository with its root directory
set to `.` and production branch set to `main`. Every push to `main` triggers
a production build. Other branches get previews. Keep the project root at
the repository root so the build can read the Rust workspace and `web/`.

`vercel.json` installs the web dependencies with `npm ci --prefix web`.
`scripts/vercel-build.sh` installs Rust and the Wasm target, fetches locked
Cargo dependencies, runs `make wasm-smoke web-release`, and copies the
validated Build Output API files to `.vercel/output/`. A failed build leaves
the current production deployment in place.

For a manual build or upload from this machine:

```bash
make web-release                   # Compile the engine, build web/ for release
make deploy-preview                # web-release, then a Vercel preview URL
make deploy                        # web-release, then Vercel production
```

- The manual deploy targets upload `web/.vercel/output` prebuilt. They require
  `vercel login` once and `cd web && vercel link` to the existing Starforge project.
- A release build has no source maps and refuses to finish without a working
  `starforge.wasm`. A published page that cannot load its engine shows an
  error instead of falling back to the mock.
