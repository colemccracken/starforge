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
    order 54 survey --target 9
    order 60 upgrade --body 3 --infra datacenter
    order 72 upgrade --body 4 --infra datacenter
    order 84 upgrade --body 3 --infra energy_producer
    order 90 upgrade --body 4 --infra energy_producer
    order 108 start-training
    order 270 upgrade --body 1 --infra shipyard_ring
    order 276 upgrade --body 1 --infra military_works
    order 282 build-unit --body 1 --unit ground_force --count 1
    order 288 survey --target 10
    order 294 build-unit --body 1 --unit warship --count 1
    order 300 survey --target 14
    order 306 survey --target 8
    order 312 survey --target 12
    order 318 survey --target 5
    order 324 survey --target 6
    order 330 assault --target 10
    order 336 survey --target 7
    order 342 survey --target 11
    order 348 survey --target 13
    order 354 survey --target 15
    order 372 build-unit --body 1 --unit ground_force --count 1
    order 402 build-unit --body 1 --unit ground_force --count 1
    order 432 build-unit --body 1 --unit ground_force --count 1
    order 462 build-unit --body 1 --unit ground_force --count 1
    order 474 assault --target 8
    order 492 build-unit --body 1 --unit ground_force --count 1
    order 522 upgrade --body 1 --infra military_works
    order 576 upgrade --body 1 --infra mining_site
    order 594 assault --target 6
    order 660 build-unit --body 1 --unit warship --count 1
    order 690 assault --target 2
    order 738 assault --target 5
    order 744 build-unit --body 1 --unit warship --count 1
    order 798 build-unit --body 1 --unit ground_force --count 1
    order 804 build-unit --body 1 --unit ground_force --count 1
    order 822 assault --target 15
    order 834 build-unit --body 1 --unit ground_force --count 1
    order 864 build-unit --body 1 --unit ground_force --count 1
    order 894 build-unit --body 1 --unit ground_force --count 1
    order 978 build-unit --body 1 --unit warship --count 1
    order 1002 send-fleet --origin 15 --target 5 --ships 1 --troops 1
    order 1062 build-unit --body 1 --unit warship --count 1
    order 1068 send-fleet --origin 1 --target 5 --ships 1 --troops 4
    order 1146 build-unit --body 1 --unit warship --count 1
    order 1170 send-fleet --origin 1 --target 5 --ships 1 --troops 0
    order 1236 build-unit --body 1 --unit warship --count 1
    order 1272 send-fleet --origin 1 --target 5 --ships 2 --troops 0
    order 1320 build-unit --body 1 --unit warship --count 1
    order 1374 assault --target 2
    order 1404 build-unit --body 1 --unit warship --count 1
    finish=1504
else
    order 54 survey --target 9
    order 60 upgrade --body 3 --infra datacenter
    order 72 upgrade --body 4 --infra datacenter
    order 84 upgrade --body 3 --infra energy_producer
    order 90 upgrade --body 4 --infra energy_producer
    order 108 start-training
    order 270 upgrade --body 1 --infra shipyard_ring
    order 276 upgrade --body 1 --infra military_works
    order 282 build-unit --body 1 --unit ground_force --count 1
    order 288 survey --target 8
    order 294 build-unit --body 1 --unit warship --count 1
    order 300 survey --target 10
    order 306 survey --target 12
    order 312 survey --target 5
    order 318 survey --target 6
    order 324 survey --target 7
    order 330 assault --target 8
    order 336 survey --target 11
    order 342 survey --target 13
    order 360 build-unit --body 1 --unit ground_force --count 1
    order 390 build-unit --body 1 --unit ground_force --count 1
    order 420 build-unit --body 1 --unit ground_force --count 1
    order 450 build-unit --body 1 --unit ground_force --count 1
    order 474 assault --target 10
    order 480 build-unit --body 1 --unit ground_force --count 1
    order 510 upgrade --body 1 --infra military_works
    order 564 upgrade --body 1 --infra mining_site
    order 594 assault --target 6
    order 648 build-unit --body 1 --unit warship --count 1
    order 678 assault --target 2
    order 732 build-unit --body 1 --unit warship --count 1
    order 738 assault --target 5
    order 786 build-unit --body 1 --unit ground_force --count 1
    order 792 build-unit --body 1 --unit ground_force --count 1
    order 822 build-unit --body 1 --unit ground_force --count 1
    order 852 build-unit --body 1 --unit ground_force --count 1
    order 858 send-fleet --origin 5 --target 1 --ships 1 --troops 1
    order 882 build-unit --body 1 --unit ground_force --count 1
    order 966 build-unit --body 1 --unit warship --count 1
    order 1056 build-unit --body 1 --unit warship --count 1
    order 1140 build-unit --body 1 --unit warship --count 1
    order 1170 assault --target 2
    order 1224 build-unit --body 1 --unit warship --count 1
    order 1308 build-unit --body 1 --unit warship --count 1
    finish=1360
fi
"$cli" step -s "$session" --ticks "$((finish-tick))"
"$cli" frame -s "$session" -p 1
echo "Session saved at $session"
