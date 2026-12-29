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
    order 366 survey --target 15
    order 372 build-unit --body 1 --unit warship --count 1
    order 378 survey --target 13
    order 384 survey --target 7
    order 390 survey --target 8
    order 396 survey --target 10
    order 402 survey --target 9
    order 408 assault --target 8
    order 414 survey --target 12
    order 420 survey --target 11
    order 426 survey --target 5
    order 432 survey --target 6
    order 438 build-unit --body 1 --unit warship --count 1
    order 456 build-unit --body 1 --unit ground_force --count 1
    order 486 assault --target 10
    order 492 build-unit --body 1 --unit ground_force --count 1
    order 516 build-unit --body 1 --unit ground_force --count 1
    order 546 build-unit --body 1 --unit ground_force --count 1
    order 558 assault --target 12
    order 576 build-unit --body 1 --unit ground_force --count 1
    order 606 upgrade --body 1 --infra military_works
    order 636 assault --target 15
    order 660 upgrade --body 1 --infra mining_site
    order 690 assault --target 2
    order 696 build-unit --body 1 --unit warship --count 1
    order 702 build-unit --body 1 --unit warship --count 1
    order 726 assault --target 11
    order 738 build-unit --body 1 --unit ground_force --count 1
    order 762 assault --target 14
    order 774 assault --target 5
    order 780 build-unit --body 1 --unit warship --count 1
    order 822 build-unit --body 1 --unit warship --count 1
    order 864 build-unit --body 1 --unit warship --count 1
    order 906 assault --target 6
    order 912 assault --target 7
    order 918 build-unit --body 1 --unit warship --count 1
    order 924 build-unit --body 1 --unit warship --count 1
    order 930 start-research --track military
    order 954 assault --target 13
    order 1056 send-fleet --origin 6 --target 1 --ships 1 --troops 4
    order 1158 assault --target 2
    order 1260 send-fleet --origin 13 --target 7 --ships 1 --troops 1
    finish=1348
else
    order 54 survey --target 8
    order 60 upgrade --body 3 --infra datacenter
    order 72 upgrade --body 4 --infra datacenter
    order 84 upgrade --body 3 --infra energy_producer
    order 90 upgrade --body 4 --infra energy_producer
    order 108 start-training
    order 348 upgrade --body 1 --infra shipyard_ring
    order 354 upgrade --body 1 --infra military_works
    order 360 build-unit --body 1 --unit ground_force --count 1
    order 366 survey --target 13
    order 372 build-unit --body 1 --unit warship --count 1
    order 378 survey --target 7
    order 384 survey --target 10
    order 390 survey --target 9
    order 396 survey --target 12
    order 402 survey --target 11
    order 408 assault --target 10
    order 414 survey --target 5
    order 420 survey --target 6
    order 426 build-unit --body 1 --unit warship --count 1
    order 444 build-unit --body 1 --unit ground_force --count 1
    order 474 assault --target 12
    order 480 build-unit --body 1 --unit ground_force --count 1
    order 504 build-unit --body 1 --unit ground_force --count 1
    order 534 build-unit --body 1 --unit ground_force --count 1
    order 552 assault --target 8
    order 564 build-unit --body 1 --unit ground_force --count 1
    order 594 upgrade --body 1 --infra military_works
    order 648 assault --target 2
    order 654 build-unit --body 1 --unit warship --count 1
    order 660 build-unit --body 1 --unit warship --count 1
    order 666 upgrade --body 1 --infra mining_site
    order 672 assault --target 11
    order 684 assault --target 5
    order 696 build-unit --body 1 --unit ground_force --count 1
    order 732 assault --target 7
    order 756 build-unit --body 1 --unit warship --count 1
    order 798 assault --target 6
    order 804 build-unit --body 1 --unit warship --count 1
    order 810 build-unit --body 1 --unit warship --count 1
    order 816 build-unit --body 1 --unit warship --count 1
    order 846 build-unit --body 1 --unit warship --count 1
    order 852 assault --target 13
    order 858 start-research --track military
    order 894 send-fleet --origin 5 --target 1 --ships 1 --troops 4
    order 996 assault --target 2
    order 1098 send-fleet --origin 13 --target 6 --ships 1 --troops 1
    finish=1186
fi
"$cli" step -s "$session" --ticks "$((finish-tick))"
"$cli" frame -s "$session" -p 1
echo "Session saved at $session"
