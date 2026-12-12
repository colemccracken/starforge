# Competitive balance playtest

The patch changes prices, output and timing in Skirmish and Full. The opening
tutorial and bot decision rules stay the same. Material prices below are in
common, volatiles and rare order.

## What changes for players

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

## Matched results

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

## Reproduce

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
