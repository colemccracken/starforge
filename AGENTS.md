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

## Recommended Flow

1. Keep one dedicated worktree on `main`.
2. Create side worktrees with `make worktree-new ARGS="<short-name>"`.
3. Build, test, and commit on `codex/...` branches.
4. Rebase onto `origin/main` before merging.
5. Fast-forward merge back into `main`.
6. Remove the side worktree with `make worktree-remove ARGS="codex/<short-name>"`.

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
The CLI uses the same simulation. From the repository root, create a fresh snapshot
and inspect the available actions with the following commands.

```bash
cargo build -p starforge-cli
cli=target/debug/starforge-cli
session=opening.json
"$cli" scenario-run --ruleset content/ruleset.opening.yaml --scenario scenarios/opening.yaml -s "$session"
"$cli" frame -s "$session" -p 1                 # add --json for the browser Frame
"$cli" survey -s "$session" -p 1 --target 4
"$cli" step -s "$session" --ticks 17
"$cli" claim -s "$session" -p 1 --target 4
"$cli" step -s "$session" --ticks 33
"$cli" upgrade -s "$session" -p 1 --body 1 --infra datacenter
"$cli" step -s "$session" --ticks 20
"$cli" upgrade -s "$session" -p 1 --body 4 --infra energy_producer
"$cli" step -s "$session" --ticks 20
"$cli" start-training -s "$session" -p 1
"$cli" step -s "$session" --ticks 120
"$cli" frame -s "$session" -p 1
```

For damaged infrastructure use `repair -s "$session" -p 1 --body 1 --infra datacenter`.
`frame --events-from INDEX` reads events starting at the previous frame's
`next_event_index`. Session files also work with the headless status, map, events,
save and load commands.

## Headless skirmish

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

Player 1 uses the opening commands. Every step also advances the bot. A surveyed
remnant can be cleared with `pacify -s skirmish.json -p 1 --origin 1 --destination ID`.
Claim after arrival. Survey a rival colony and use `raid -s skirmish.json -p 1 --target ID`
to cut its uplink. The owner can restore it immediately with `repair --body ID --infra relay_uplink`
and the usual session and player flags. Build military works and use `assault -s skirmish.json -p 1 --target ID`
to capture a surveyed world. Reaching Strategic or taking the rival home nexus wins.
The frame gives the launch strength, target defence and sensor-visible incoming flights.
Use `--p1 aggressor --p2 standard` to exercise military play. The
harness reports games still in progress at tick 3600 as unfinished. It logs intervals over 40 ticks and the three longest for the chosen side. Use `new_game` with `"mode":"skirmish"` in the browser ABI. An omitted mode starts the opening.
