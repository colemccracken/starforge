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
order 42 survey --target 4
order 48 claim --target 4
if [[ "$mode" == full ]]; then
    order 54 survey --target 14
    order 60 upgrade --body 3 --infra datacenter
    order 72 upgrade --body 4 --infra datacenter
    order 84 upgrade --body 3 --infra energy_producer
    order 90 upgrade --body 4 --infra energy_producer
    order 108 start-training
    order 348 upgrade --body 1 --infra shipyard_ring
    order 354 upgrade --body 1 --infra military_works
    order 360 build-unit --body 1 --unit ground_force --count 1
    order 366 survey --target 7
    order 372 build-unit --body 1 --unit warship --count 1
    order 378 survey --target 15
    order 384 survey --target 8
    order 390 survey --target 9
    order 396 survey --target 11
    order 402 survey --target 13
    order 408 assault --target 15
    order 414 survey --target 10
    order 420 survey --target 12
    order 426 survey --target 5
    order 432 survey --target 6
    order 438 build-unit --body 1 --unit warship --count 1
    order 456 build-unit --body 1 --unit ground_force --count 1
    order 486 assault --target 11
    order 492 build-unit --body 1 --unit ground_force --count 1
    order 516 build-unit --body 1 --unit ground_force --count 1
    order 540 assault --target 10
    order 546 build-unit --body 1 --unit warship --count 1
    order 552 build-unit --body 1 --unit ground_force --count 1
    order 558 upgrade --body 1 --infra mining_site
    order 576 assault --target 12
    order 594 build-unit --body 1 --unit ground_force --count 1
    order 624 assault --target 13
    order 660 assault --target 6
    order 666 build-unit --body 1 --unit warship --count 1
    order 672 upgrade --body 1 --infra military_works
    order 696 assault --target 2
    order 726 assault --target 14
    order 744 assault --target 5
    order 750 build-unit --body 1 --unit warship --count 1
    order 756 build-unit --body 1 --unit warship --count 1
    order 762 build-unit --body 1 --unit warship --count 1
    order 798 build-unit --body 1 --unit warship --count 1
    order 822 build-unit --body 1 --unit ground_force --count 1
    order 828 send-fleet --origin 6 --target 1 --ships 1 --troops 1
    order 840 build-unit --body 1 --unit ground_force --count 1
    order 846 assault --target 7
    order 870 build-unit --body 1 --unit warship --count 1
    order 912 assault --target 8
    order 930 assault --target 2
    order 936 start-research --track military
    order 1056 send-fleet --origin 8 --target 7 --ships 1 --troops 1
    finish=1120
else
    order 54 survey --target 9
    order 60 upgrade --body 3 --infra datacenter
    order 72 upgrade --body 4 --infra datacenter
    order 84 upgrade --body 3 --infra energy_producer
    order 90 upgrade --body 4 --infra energy_producer
    order 108 start-training
    order 348 upgrade --body 1 --infra shipyard_ring
    order 354 upgrade --body 1 --infra military_works
    order 360 build-unit --body 1 --unit ground_force --count 1
    order 366 survey --target 7
    order 372 build-unit --body 1 --unit warship --count 1
    order 378 survey --target 10
    order 384 survey --target 8
    order 390 survey --target 11
    order 396 survey --target 13
    order 402 survey --target 12
    order 408 assault --target 10
    order 414 survey --target 5
    order 420 survey --target 6
    order 426 build-unit --body 1 --unit warship --count 1
    order 444 build-unit --body 1 --unit ground_force --count 1
    order 474 assault --target 11
    order 480 build-unit --body 1 --unit ground_force --count 1
    order 504 build-unit --body 1 --unit ground_force --count 1
    order 534 build-unit --body 1 --unit ground_force --count 1
    order 546 assault --target 8
    order 564 build-unit --body 1 --unit ground_force --count 1
    order 594 upgrade --body 1 --infra military_works
    order 612 assault --target 7
    order 648 upgrade --body 1 --infra mining_site
    order 666 assault --target 12
    order 732 assault --target 13
    order 738 build-unit --body 1 --unit warship --count 1
    order 744 build-unit --body 1 --unit warship --count 1
    order 750 build-unit --body 1 --unit warship --count 1
    order 768 assault --target 2
    order 786 assault --target 6
    order 792 build-unit --body 1 --unit warship --count 1
    order 798 build-unit --body 1 --unit warship --count 1
    order 834 build-unit --body 1 --unit warship --count 1
    order 858 assault --target 5
    order 876 build-unit --body 1 --unit warship --count 1
    order 888 build-unit --body 1 --unit ground_force --count 1
    order 894 build-unit --body 1 --unit ground_force --count 1
    order 906 build-unit --body 1 --unit ground_force --count 1
    order 918 build-unit --body 1 --unit ground_force --count 1
    order 948 send-fleet --origin 6 --target 1 --ships 1 --troops 1
    order 954 assault --target 2
    order 960 start-research --track military
    order 1056 send-fleet --origin 5 --target 1 --ships 1 --troops 1
    order 1068 assault --target 2
    order 1074 build-unit --body 1 --unit ground_force --count 1
    order 1170 land --body 2
    finish=1255
fi
"$cli" step -s "$session" --ticks "$((finish-tick))"
"$cli" frame -s "$session" -p 1
echo "Session saved at $session"
