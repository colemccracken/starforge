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
order 30 survey --target 3
order 36 claim --target 3
order 42 survey --target 13
order 60 claim --target 13
if [[ "$mode" == full ]]; then
    order 66 survey --target 14
    order 72 upgrade --body 3 --infra datacenter
    order 84 survey --target 10
    order 96 upgrade --body 3 --infra energy_producer
    order 102 claim --target 10
    order 108 survey --target 7
    order 114 upgrade --body 13 --infra energy_producer
    order 120 upgrade --body 13 --infra datacenter
    order 144 start-training
    order 384 upgrade --body 1 --infra shipyard_ring
    order 390 upgrade --body 1 --infra military_works
    order 396 build-unit --body 1 --unit ground_force --count 1
    order 402 survey --target 8
    order 408 build-unit --body 1 --unit warship --count 1
    order 414 survey --target 15
    order 420 survey --target 9
    order 426 survey --target 11
    order 432 survey --target 12
    order 438 survey --target 5
    order 444 assault --target 8
    order 450 survey --target 4
    order 456 survey --target 6
    order 462 build-unit --body 1 --unit warship --count 1
    order 486 build-unit --body 1 --unit ground_force --count 1
    order 510 assault --target 9
    order 516 build-unit --body 1 --unit ground_force --count 1
    order 546 build-unit --body 1 --unit ground_force --count 1
    order 576 build-unit --body 1 --unit ground_force --count 1
    order 582 assault --target 7
    order 606 build-unit --body 1 --unit ground_force --count 1
    order 636 upgrade --body 1 --infra military_works
    order 648 assault --target 11
    order 654 build-unit --body 1 --unit warship --count 1
    order 660 build-unit --body 1 --unit warship --count 1
    order 684 assault --target 15
    order 696 upgrade --body 1 --infra mining_site
    order 702 assault --target 12
    order 708 build-unit --body 1 --unit warship --count 1
    order 714 build-unit --body 1 --unit warship --count 1
    order 768 assault --target 6
    order 774 build-unit --body 1 --unit warship --count 1
    order 804 build-unit --body 1 --unit warship --count 1
    order 810 assault --target 4
    order 822 assault --target 5
    order 828 start-research --track military
    order 918 assault --target 2
    order 984 build-unit --body 1 --unit warship --count 1
    order 990 build-unit --body 1 --unit ground_force --count 1
    order 996 send-fleet --origin 4 --target 1 --ships 1 --troops 4
    order 1098 assault --target 2
    finish=1288
else
    order 66 survey --target 7
    order 72 upgrade --body 3 --infra datacenter
    order 84 claim --target 7
    order 90 survey --target 10
    order 96 upgrade --body 3 --infra energy_producer
    order 108 claim --target 10
    order 114 upgrade --body 13 --infra energy_producer
    order 120 upgrade --body 13 --infra datacenter
    order 144 start-training
    order 384 upgrade --body 1 --infra shipyard_ring
    order 390 upgrade --body 1 --infra military_works
    order 396 build-unit --body 1 --unit ground_force --count 1
    order 402 survey --target 8
    order 408 build-unit --body 1 --unit warship --count 1
    order 414 survey --target 11
    order 420 survey --target 12
    order 426 survey --target 9
    order 432 survey --target 5
    order 438 survey --target 4
    order 444 assault --target 8
    order 450 survey --target 6
    order 456 build-unit --body 1 --unit warship --count 1
    order 462 build-unit --body 1 --unit warship --count 1
    order 468 build-unit --body 1 --unit warship --count 1
    order 474 build-unit --body 1 --unit warship --count 1
    order 480 build-unit --body 1 --unit warship --count 1
    order 486 build-unit --body 1 --unit warship --count 1
    order 492 build-unit --body 1 --unit warship --count 1
    order 498 build-unit --body 1 --unit ground_force --count 1
    order 504 build-unit --body 1 --unit ground_force --count 1
    order 510 build-unit --body 1 --unit ground_force --count 1
    order 522 build-unit --body 1 --unit ground_force --count 1
    order 534 build-unit --body 1 --unit ground_force --count 1
    order 576 start-research --track military
    order 582 assault --target 11
    order 636 upgrade --body 1 --infra mining_site
    order 672 assault --target 12
    order 690 upgrade --body 1 --infra military_works
    order 702 assault --target 2
    order 774 build-unit --body 1 --unit warship --count 1
    order 780 build-unit --body 1 --unit ground_force --count 1
    order 804 assault --target 4
    order 828 assault --target 2
    order 984 assault --target 5
    finish=989
fi
"$cli" step -s "$session" --ticks "$((finish-tick))"
"$cli" frame -s "$session" -p 1
echo "Session saved at $session"
