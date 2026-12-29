# Competitive balance playtest

## Stars and habitable zones

All 38,000 openings passed the eight parity checks for departures from
tick 0 through 240. The sweep covered seeds 0–4,749 in Skirmish and Full
with one through four players. Solo checks the corresponding duel.
Of these openings, 1,517 (3.99%) needed a new layout. Every seed retained
its star, spacing, planet focus, moon count and orbital speed. All passed
within six attempts and none needed the symmetric fallback. The longest
survey and claim for a safe rich barren world took 38 ticks (limit 45).

| Mode | Solo retries | Two players | Three players | Four players |
| --- | ---: | ---: | ---: | ---: |
| Skirmish | 116 | 116 | 256 | 300 |
| Full | 108 | 108 | 228 | 285 |

The 4,750 seeds included 1,137 red dwarfs, 1,212 orange dwarfs, 1,220
yellow dwarfs and 1,181 yellow-white stars. They covered 4,072 distinct
settings. A separate test of the random draws found all 16,160 possible
combinations. The opening checks measure access to resources and objectives.
They do not predict win rates.

To repeat the four-player Full sample, run
`target/release/starforge-cli map-parity --mode full --players 4 --seed 0 --seeds 4750`.

## Previous generator with variable orbital speed

Across 48,888 generated systems, all 4,040 combinations of spacing, planet
focus, moon count and orbital speed passed the opening checks in each mode
and table size. Each of the eight groups included seeds 0–4,749, the first
seed for each of the 1,354 combinations missing from that range and the seven
boundary seeds listed below. Every system passed within five attempts.
None needed the symmetric fallback. The longest survey and claim for a
safe rich barren world took 37 ticks. The largest simultaneous gap was eight.

The table shows how often the first layout failed parity on the 4,750
consecutive seeds. Skirmish and Full had the same counts. Each retry kept
the original orbital speed and all three other settings.

| Orbital speed | Seeds | Two players | Three players | Four players |
| --- | ---: | ---: | ---: | ---: |
| 0.5× | 733 | 5.05% | 12.41% | 17.19% |
| 0.75× | 794 | 4.66% | 11.46% | 14.36% |
| 1× | 1,636 | 4.65% | 10.70% | 16.87% |
| 1.25× | 813 | 3.32% | 9.84% | 15.01% |
| 1.5× | 774 | 3.62% | 10.85% | 15.50% |
| All speeds | 4,750 | 4.32% | 10.97% | 15.96% |

These commands covered the four-player sample and the first appearance of
every combination in that version.

```bash
target/release/starforge-cli map-parity --mode full --players 4 --seed 0 --seeds 4750
target/release/starforge-cli map-parity --mode full --players 4 --seed 0 --seeds 46172
```

## Previous generator with independent spacing, planet focus and moon count

The release audit covered 16,648 systems across both modes and all four
table sizes. Each group included seeds 0–1,999, the seven boundary seeds
listed below and the first seed for each of the 74 combinations absent
from that range. All 808 combinations occurred in each group. All systems
passed within four attempts. No fallback was needed.

These counts use only the 2,000 consecutive seeds. Each seed kept the same
three settings across modes and player counts.

| Planet focus | One moon per home | Two moons per home |
| --- | ---: | ---: |
| Habitable | 237 | 253 |
| Ice | 252 | 264 |
| Asteroid belt | 246 | 269 |
| Volcanic | 244 | 235 |

Independently timing the survey and claim at every departure from tick 0
through 240 confirmed each seat kept a distinct safe rich barren world.
The highest observed trip time was 37 ticks and the largest gap was eight.
The median worst gap across the consecutive seeds was three ticks in duels,
five with three players and six with four players. The seed-42 conquest
replays finished at tick 1,186 in Skirmish and 1,348 in Full.

## Previous generator with four exclusive archetypes

The release generator passed 80,056 checks across Skirmish and Full, one
through four players, seeds 0–9,999 and seven boundary values per combination.
The boundary seeds were 2³²−1, 2⁵³−1, 2⁵³, 2⁶³−1, 2⁶³, 2⁶⁴−2 and 2⁶⁴−1.
Solo matched the corresponding duel's terrain and assessment, with the second
home vacant. Of the 60,000 multiplayer maps on consecutive seeds, 6,275
needed another set of phases. All passed within six attempts. No seed used
the final symmetric fallback. Unit tests force it for each system type and
seat count and reject rules that make every barren world hazardous.

An independent calculation tracked the fastest safe rich barren world at
every launch tick from 0 through 240. Each seat kept its own distinct target
throughout. The slowest survey followed immediately by a claim took 37 ticks.
The following gaps are the worst simultaneous difference on each seed, in
ticks. Both modes gave the same values.

| Seats | Median gap | 95th percentile | Largest gap | Mean of each seat's slowest trip in Full |
| ---: | ---: | ---: | ---: | --- |
| 2 | 3 | 7 | 8 | 31.28, 31.30 |
| 3 | 5 | 7 | 8 | 31.22, 31.24, 31.26 |
| 4 | 6 | 8 | 8 | 31.20, 31.19, 31.17, 31.17 |

For a concrete comparison, both browser engines played Full duel seed 11.
Each seat tried each barren world in a fresh match, surveying at tick 0
and claiming on probe arrival. The fastest routes took 28 and 125 ticks
before the change, then 28 and 33 ticks with the new generator. Across
all 241 launch times the new map's largest gap was six ticks. The new
engine also loaded the previous engine's save with its geography intact.

Across 10,000 Full duels there were 2,525 compact systems, 2,510 frontier
systems, 2,420 asteroid belts and 2,545 with twin moons. Three- and
four-player maps each had 2,488 compact, 2,517 frontier, 2,580 asteroid
belt and 2,415 twin-moon systems. The count of bodies stayed within the
existing budgets.

### Identical Standard bots in Full

All 480 games below finished by the tick limit. The table uses consecutive
seeds starting at zero. The three- and four-seat comparisons use the first
120 games of each run. These are observations for one bot strategy. They
cannot establish equal win probabilities for humans or other strategies.

| Seats | Games | P1 wins | P2 wins | P3 wins | P4 wins |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 240 | 119 | 121 | — | — |
| 3 | 120 | 35 | 44 | 41 | — |
| 4 | 120 | 33 | 29 | 34 | 24 |

To reproduce the checks, build the release CLI and vary `--mode` and
`--players` in the first command. Add `--json` for the individual reports.

```bash
target/release/starforge-cli map-parity --mode full --players 4 --seed 0 --seeds 10000
target/release/starforge-cli bot-match --mode full --players standard,standard --seed 0 --seeds 240
target/release/starforge-cli bot-match --mode full --players standard,standard,standard --seed 0 --seeds 120
target/release/starforge-cli bot-match --mode full --players standard,standard,standard,standard --seed 0 --seeds 120
```

The seed-42 conquest replays now finish at tick 1,255 in Skirmish and
1,120 in Full. The earlier playtests below used the previous generator.

## Four playable ages

The release CLI finished all 48 games on seeds 0 through 11 with both the old
and new rules. Duels paired Standard with Aggressor. Four-player games used
Standard, Easy, Standard and Aggressor in seat order.

| Mode | Seats | Model wins | Conquest wins | Median end tick | Previous median |
| --- | ---: | ---: | ---: | ---: | ---: |
| Skirmish | 2 | 12 | 0 | 1,458 | 1,640 |
| Skirmish | 4 | 12 | 0 | 1,346 | 1,583 |
| Full | 2 | 9 | 3 | 2,474.5 | 2,226.5 |
| Full | 4 | 12 | 0 | 2,450.5 | 2,544.5 |

The clearest shift was in Skirmish duels. Previously four ended by conquest.
With ships first available at Analytical and victory at Strategic, every
bot duel ended by training. The scripted attack against Easy on seed 42 still
captured the homeworld at tick 989 in Skirmish and tick 1,288 in Full.

Full duels had three conquests, down from four. In both versions, every
four-player game ended by model victory. Individual homeworld losses still
eliminated seats. These results cover a small set of seeds and fixed lineups.

Run the following for each of `skirmish` and `full` with the release CLI.

```bash
mode=full
target/release/starforge-cli bot-match --mode "$mode" --seed 0 --seeds 12 --players standard,aggressor
target/release/starforge-cli bot-match --mode "$mode" --seed 0 --seeds 12 --players standard,easy,standard,aggressor
```

## Research catalog

The competitive Full catalog has 61 projects. After Foundation, each track offers four projects per age. Two take roughly half the time and throughput of the larger projects. All can be purchased once. One completed project meets the requirement for the next age in its track.

### Training costs in the Strategic fixture

Open `?state=mind-choices&tree=research` in the development build. This Full game starts at tick 1,602 with all 20 Analytical projects available. Select projects in the Training row. The table records the engine’s quote for the next model run after completing the listed projects in order.

| Completed so far | Tick | Run time in ticks | Common | Volatiles | Rare |
| --- | ---: | ---: | ---: | ---: | ---: |
| None | 1,602 | 290 | 1,400 | 1,050 | 1,200 |
| Batch Packing | 1,640 | 290 | 1,400 | 840 | 1,200 |
| Add Mixed Precision | 1,715 | 261 | 1,400 | 840 | 1,200 |
| Add Synthetic Data | 1,850 | 261 | 1,400 | 840 | 0 |

Batch Packing alone opens all four Strategic Training projects. Mixed Precision still applies when purchased afterward at Analytical. To compare the reverse order, reload and start with Mixed Precision. Its first completion comes at tick 1,677 and shortens the run to 261 ticks while leaving the volatile cost at 1,050.

### Construction and support in a battle forecast

For a fleet of one warship and eight ground forces, the Full battle calculator quotes the following serial build times and minimum military works levels. The material bill stays at 815 common, 325 volatiles and 445 rare.

| Military projects | Build ticks | Works levels |
| --- | ---: | ---: |
| None | 180 | 2 |
| Simulator Drills | 148 | 2 |
| Add Rapid Assembly | 94 | 2 |
| Add Forward Bases | 94 | 1 |

The first saving applies to eight ground units. The second applies to all nine units. Forward Bases lets a single level 1 military works support all eight troops.

### Transcendent and existing fixtures

Open `?state=mind-paths` to start with all 20 level 4 projects available. Payload Fabrication and Checkpoint Replication can run together. After both complete, the other level 4 projects and the unfinished lower levels remain available.

Use `?state=stalled` to check the repair list across two worlds and `?state=esc-crippled` to find offline installations.

## Earlier economy playtest

The results below predate the smaller systems and homeworld victory rules.

The patch changes prices, output and timing in Skirmish and Full. The opening
tutorial and bot decision rules stay the same. Material prices below are in
common, volatiles and rare order.

### What changes for players

* **Mining.** A high-yield mine producing two units per tick used to round
  down to two again after a 300/54/18 upgrade. Raising growth per additional
  level from 48% to 50% makes that three. The home mine also gains a unit
  at level two compared with the old rules, making early investment stronger.
* **Expansion.** The 50% claim discount remains on moons. A rich asteroid
  with 180/35/20 in stores used to pay back its survey and claim with 75/10/15
  left over. At the standard 150/40/10 claim price, the same expedition breaks
  even on common, costs ten volatiles and returns ten rare before production.
* **Compute.** The Economic Optimizer costs 35 throughput, up from 20, and
  adds 50/70/90% construction work across the three unlocked tiers, down from
  80/100/120%. Logistics drops from 54 to 39 and the Research Director from
  64 to 48. With 140 free at Analytical, a Scout and two projects use 134.
  An Optimizer, a Director and one project use 138. Keeping the Optimizer
  alongside two projects requires 145.
* **Research and training.** Research costs 200/120/175 then 420/300/340.
  Strategic training costs 950/900/900 and Transcendent costs 1600/1250/1450.
  This puts more demand on volatiles and frees common for construction.
* **Territory.** A first defense lattice costs 210/60/70, up from 180/38/48.
  Occupation takes 80 ticks instead of 96. A distant relief fleet has less
  time to arrive, while a nearby reserve can still break the occupation.

### Matched results

The release CLI completed 528 scenarios on baseline `3e7e225` and the same
528 on the patch. Every match finished within the harness limit. These
results describe the tested bots and seeds. Human win rates may differ.

| Measure | Before | After |
| --- | ---: | ---: |
| Skirmish duels with a capture, Standard vs Aggressor | 48/96 | 62/96 |
| Full duels with a capture, Standard vs Aggressor | 73/96 | 90/96 |
| Median finish tick for these Skirmish duels | 1,655 | 1,655 |
| Median finish tick for these Full duels | 2,716 | 2,679.5 |
| Aggressor wins in those Skirmish duels | 63/96 | 65/96 |
| Aggressor wins in those Full duels | 35/96 | 40/96 |
| Research First wins against Standard in Skirmish | 9/48 | 15/48 |
| Research First wins against Standard in Full | 5/48 | 11/48 |

In Standard mirrors, the share of seat one's samples with more than four
times the largest relevant volatile cost fell from 19.9% to 14.0% in
Skirmish and from 29.0% to 21.3% in Full. This uses the CLI's 20-tick
samples including the cost to restart or fund the next run.

Conquest remains rare between Standard and Aggressor. Just one of 192
duels ended that way on each ruleset. Against Easy, Aggressor won by
conquest in 7 of 24 patched Skirmishes and all 24 patched Full games.
The seed 42 scripted conquest against Easy finished at ticks 2,702 and
2,440 respectively. The four-seat Skirmish replay on seed 3 lost when
expanding through incoming fleets. Defending threatened colonies first
led to a model victory at tick 1,678.

### Reproduce

Run the following from each checkout. Separate target directories keep
the CLI reading its own checkout's rules when worktrees share build output.

```bash
export CARGO_TARGET_DIR="$(mktemp -d)"
cargo build --release -p starforge-cli
cli="$CARGO_TARGET_DIR/release/starforge-cli"
for mode in skirmish full; do
    for seed in 0 100; do
        for players in standard,aggressor aggressor,standard standard,standard; do
            "$cli" bot-match --mode "$mode" --seed "$seed" --seeds 24 --players "$players"
        done
    done
    for players in standard,research-first research-first,standard aggressor,easy standard,easy,aggressor; do
        "$cli" bot-match --mode "$mode" --seed 0 --seeds 24 --players "$players"
    done
    "$cli" bot-match --mode "$mode" --seed 100 --seeds 24 --players standard,easy,standard,aggressor
done
```

For browser campaigns, run `make wasm-smoke`. It plays through the public
engine interface and checks the mine quote, actual output, relief, conquest,
model victories, save continuation and fixture states.
