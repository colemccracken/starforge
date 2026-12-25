#!/usr/bin/env bash
# Replay the seed-42 conquest campaign against Easy from the repository root.
set -euo pipefail
cli=${STARFORGE_CLI:-target/release/starforge-cli}
session=${1:-$(mktemp -d)/conquest.json}
mode=${2:-skirmish}
if [[ -e "$session" ]]; then
    echo "Choose a fresh session path. $session already exists." >&2
    exit 1
fi
"$cli" skirmish --mode "$mode" --seed 42 --rival easy -s "$session"
tick=0
order() {
    local when=$1 action=$2
    shift 2
    if (( when > tick )); then
        "$cli" step -s "$session" --ticks "$((when-tick))" >/dev/null
    fi
    tick=$when
    "$cli" "$action" -s "$session" -p 1 "$@"
}
order 0 survey --target 2
order 6 upgrade --body 1 --infra datacenter
order 30 survey --target 3
order 36 claim --target 3
order 42 survey --target 13
order 60 claim --target 13
if [[ "$mode" == full ]]; then
    order 66 survey --target 14
    order 72 upgrade --body 3 --infra energy_producer
    order 84 survey --target 10
    order 96 upgrade --body 3 --infra datacenter
    order 102 survey --target 7
    order 114 upgrade --body 13 --infra datacenter
    order 120 start-training
    order 168 upgrade --body 1 --infra mining_site
    order 246 upgrade --body 1 --infra mining_site
    order 360 upgrade --body 1 --infra shipyard_ring
    order 366 upgrade --body 1 --infra military_works
    order 390 build-unit --body 1 --unit ground_force --count 1
    order 396 build-unit --body 1 --unit ground_force --count 1
    order 408 build-unit --body 1 --unit ground_force --count 1
    order 420 build-unit --body 1 --unit ground_force --count 1
    order 438 build-unit --body 1 --unit ground_force --count 1
    order 450 build-unit --body 1 --unit ground_force --count 1
    order 498 build-unit --body 1 --unit warship --count 1
    order 504 survey --target 15
    order 510 survey --target 9
    order 516 survey --target 8
    order 522 survey --target 11
    order 528 survey --target 12
    order 534 assault --target 2
    order 540 survey --target 4
    order 546 survey --target 5
    order 552 survey --target 6
    order 558 build-unit --body 1 --unit warship --count 1
    order 600 build-unit --body 1 --unit warship --count 1
    order 642 build-unit --body 1 --unit warship --count 1
    order 660 build-unit --body 1 --unit ground_force --count 1
    order 672 build-unit --body 1 --unit ground_force --count 1
    order 690 assault --target 2
    order 696 build-unit --body 1 --unit ground_force --count 1
    order 702 build-unit --body 1 --unit ground_force --count 1
    order 720 build-unit --body 1 --unit ground_force --count 1
    order 732 build-unit --body 1 --unit ground_force --count 1
    order 774 build-unit --body 1 --unit warship --count 1
    order 816 assault --target 5
    finish=875
else
    order 66 survey --target 7
    order 72 upgrade --body 3 --infra energy_producer
    order 84 claim --target 7
    order 90 survey --target 10
    order 108 survey --target 8
    order 114 upgrade --body 3 --infra datacenter
    order 120 upgrade --body 13 --infra datacenter
    order 138 start-training
    order 174 upgrade --body 1 --infra mining_site
    order 252 upgrade --body 1 --infra mining_site
    order 378 upgrade --body 1 --infra shipyard_ring
    order 384 upgrade --body 1 --infra military_works
    order 402 build-unit --body 1 --unit warship --count 1
    order 408 build-unit --body 1 --unit warship --count 1
    order 414 build-unit --body 1 --unit warship --count 1
    order 420 build-unit --body 1 --unit warship --count 1
    order 426 build-unit --body 1 --unit ground_force --count 1
    order 432 survey --target 11
    order 438 survey --target 12
    order 444 survey --target 9
    order 450 survey --target 5
    order 456 survey --target 4
    order 462 survey --target 6
    order 468 build-unit --body 1 --unit ground_force --count 1
    order 474 build-unit --body 1 --unit ground_force --count 1
    order 480 build-unit --body 1 --unit ground_force --count 1
    order 486 build-unit --body 1 --unit ground_force --count 1
    order 492 build-unit --body 1 --unit ground_force --count 1
    order 534 assault --target 2
    finish=719
fi
"$cli" step -s "$session" --ticks "$((finish-tick))"
"$cli" frame -s "$session" -p 1
echo "Session saved at $session"
