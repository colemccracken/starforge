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
order 42 survey --target 17
order 54 claim --target 17
order 60 survey --target 13
order 66 upgrade --body 3 --infra energy_producer
order 78 claim --target 13
order 84 survey --target 14
order 102 upgrade --body 3 --infra datacenter
order 108 upgrade --body 17 --infra datacenter
order 132 start-training
order 150 upgrade --body 1 --infra mining_site
order 210 upgrade --body 1 --infra mining_site
order 372 upgrade --body 1 --infra shipyard_ring
order 378 upgrade --body 1 --infra military_works
order 396 build-unit --body 1 --unit warship --count 1
order 408 build-unit --body 1 --unit ground_force --count 1
if [[ "$mode" == full ]]; then
    order 414 survey --target 18
    order 420 survey --target 20
    order 426 survey --target 9
    order 432 survey --target 10
    order 438 survey --target 15
    order 444 assault --target 2
    order 450 survey --target 11
    order 456 survey --target 12
    order 462 survey --target 6
    order 468 survey --target 7
    order 474 survey --target 8
    order 480 survey --target 16
    order 486 survey --target 19
    order 492 survey --target 21
    order 498 survey --target 4
    order 504 survey --target 5
    order 510 build-unit --body 1 --unit warship --count 1
    order 516 build-unit --body 1 --unit ground_force --count 1
    order 522 build-unit --body 1 --unit ground_force --count 1
    order 534 build-unit --body 1 --unit ground_force --count 1
    order 552 build-unit --body 1 --unit ground_force --count 1
    order 558 assault --target 5
    order 564 build-unit --body 1 --unit ground_force --count 1
    order 582 build-unit --body 1 --unit ground_force --count 1
    order 624 build-unit --body 1 --unit warship --count 1
    order 666 build-unit --body 1 --unit warship --count 1
    order 684 assault --target 15
    order 708 build-unit --body 1 --unit warship --count 1
    order 738 assault --target 10
    order 810 assault --target 8
    order 876 assault --target 14
    order 930 assault --target 16
    order 996 assault --target 18
    order 1050 assault --target 20
    order 1134 assault --target 7
    order 1200 assault --target 12
    order 1260 assault --target 4
    order 1338 assault --target 11
    order 1404 assault --target 19
    order 1458 assault --target 21
    order 1524 send-fleet --origin 19 --target 1 --ships 1 --troops 1
    order 1620 send-fleet --origin 21 --target 1 --ships 1 --troops 5
    order 1680 assault --target 2
    order 2310 assault --target 6
    order 2406 upgrade --body 1 --infra mining_site
    finish=2440
else
    order 414 survey --target 15
    order 420 survey --target 8
    order 426 survey --target 9
    order 432 survey --target 10
    order 438 survey --target 18
    order 444 assault --target 2
    order 450 survey --target 12
    order 456 survey --target 11
    order 462 survey --target 6
    order 468 survey --target 7
    order 474 survey --target 16
    order 480 survey --target 19
    order 486 survey --target 4
    order 492 survey --target 5
    order 498 build-unit --body 1 --unit warship --count 1
    order 504 build-unit --body 1 --unit ground_force --count 1
    order 516 build-unit --body 1 --unit ground_force --count 1
    order 528 build-unit --body 1 --unit ground_force --count 1
    order 546 assault --target 5
    order 552 build-unit --body 1 --unit ground_force --count 1
    order 558 build-unit --body 1 --unit ground_force --count 1
    order 600 build-unit --body 1 --unit warship --count 1
    order 624 assault --target 12
    order 630 build-unit --body 1 --unit warship --count 1
    order 654 assault --target 16
    order 726 assault --target 10
    order 756 assault --target 8
    order 780 assault --target 15
    order 804 build-unit --body 1 --unit warship --count 1
    order 810 build-unit --body 1 --unit ground_force --count 1
    order 852 assault --target 9
    order 864 assault --target 7
    order 984 send-fleet --origin 7 --target 15 --ships 1 --troops 1
    order 1026 send-fleet --origin 9 --target 15 --ships 2 --troops 1
    order 1068 assault --target 8
    order 1200 assault --target 14
    order 1326 assault --target 18
    order 1464 assault --target 4
    order 1638 assault --target 19
    order 2202 upgrade --body 1 --infra mining_site
    order 2466 upgrade --body 1 --infra mining_site
    order 2526 assault --target 6
    finish=2702
fi
"$cli" step -s "$session" --ticks "$((finish-tick))"
"$cli" frame -s "$session" -p 1
echo "Session saved at $session"
