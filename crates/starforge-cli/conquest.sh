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
order 90 upgrade --body 3 --infra datacenter
order 102 upgrade --body 17 --infra datacenter
order 120 start-training
order 138 upgrade --body 1 --infra mining_site
order 204 upgrade --body 1 --infra mining_site
order 360 upgrade --body 1 --infra shipyard_ring
order 384 build-unit --body 1 --unit warship --count 1
if [[ "$mode" == full ]]; then
    order 390 survey --target 8
    order 396 survey --target 15
    order 402 survey --target 20
    order 408 survey --target 9
    order 414 survey --target 10
    order 420 survey --target 7
    order 426 survey --target 18
    order 432 survey --target 11
    order 438 survey --target 12
    order 444 survey --target 6
    order 450 survey --target 16
    order 456 survey --target 19
    order 462 survey --target 21
    order 468 survey --target 4
    order 474 survey --target 5
    order 546 build-unit --body 1 --unit warship --count 1
    order 630 build-unit --body 1 --unit warship --count 1
    order 714 build-unit --body 1 --unit warship --count 1
    order 852 upgrade --body 1 --infra military_works
    order 882 build-unit --body 1 --unit ground_force --count 1
    order 906 assault --target 2
    order 912 build-unit --body 1 --unit ground_force --count 1
    order 942 build-unit --body 1 --unit ground_force --count 1
    order 972 build-unit --body 1 --unit ground_force --count 1
    order 1002 build-unit --body 1 --unit ground_force --count 1
    order 1032 build-unit --body 1 --unit ground_force --count 1
    order 1062 build-unit --body 1 --unit ground_force --count 1
    order 1146 build-unit --body 1 --unit warship --count 1
    order 1176 assault --target 2
    order 1374 assault --target 5
    order 1512 assault --target 8
    order 1602 upgrade --body 1 --infra mining_site
    order 1650 upgrade --body 1 --infra mining_site
    order 1674 assault --target 7
    order 1812 assault --target 10
    order 1854 build-unit --body 1 --unit ground_force --count 1
    order 1950 assault --target 11
    order 2088 assault --target 14
    order 2130 build-unit --body 1 --unit warship --count 1
    order 2160 assault --target 21
    order 2226 assault --target 19
    order 2298 assault --target 4
    order 2364 assault --target 15
    order 2412 build-unit --body 1 --unit warship --count 1
    order 2418 build-unit --body 1 --unit warship --count 1
    order 2424 build-unit --body 1 --unit warship --count 1
    order 2430 build-unit --body 1 --unit ground_force --count 1
    order 2436 build-unit --body 1 --unit ground_force --count 1
    order 2442 build-unit --body 1 --unit ground_force --count 1
    order 2448 build-unit --body 1 --unit ground_force --count 1
    order 2454 build-unit --body 1 --unit ground_force --count 1
    order 2490 assault --target 16
    order 2520 assault --target 12
    order 2628 assault --target 18
    order 2670 assault --target 20
    order 2766 assault --target 6
    order 2952 send-fleet --origin 6 --target 20 --ships 1 --troops 1
    order 3180 assault --target 15
    order 3222 build-unit --body 1 --unit ground_force --count 1
    order 3228 build-unit --body 1 --unit ground_force --count 1
    order 3234 send-fleet --origin 15 --target 1 --ships 1 --troops 0
    order 3312 assault --target 15
    finish=3475
else
    order 390 survey --target 15
    order 396 survey --target 10
    order 402 survey --target 9
    order 408 survey --target 18
    order 414 survey --target 8
    order 420 survey --target 7
    order 426 survey --target 12
    order 432 survey --target 11
    order 438 survey --target 6
    order 444 survey --target 16
    order 450 survey --target 19
    order 456 survey --target 4
    order 462 survey --target 5
    order 534 build-unit --body 1 --unit warship --count 1
    order 624 build-unit --body 1 --unit warship --count 1
    order 708 build-unit --body 1 --unit warship --count 1
    order 840 upgrade --body 1 --infra military_works
    order 870 build-unit --body 1 --unit ground_force --count 1
    order 894 assault --target 2
    order 900 build-unit --body 1 --unit ground_force --count 1
    order 930 build-unit --body 1 --unit ground_force --count 1
    order 960 build-unit --body 1 --unit ground_force --count 1
    order 990 build-unit --body 1 --unit ground_force --count 1
    order 1020 build-unit --body 1 --unit ground_force --count 1
    order 1050 build-unit --body 1 --unit ground_force --count 1
    order 1134 build-unit --body 1 --unit warship --count 1
    order 1164 assault --target 2
    order 1266 build-unit --body 1 --unit ground_force --count 1
    order 1362 assault --target 4
    order 1500 assault --target 5
    order 1542 build-unit --body 1 --unit warship --count 1
    order 1572 assault --target 14
    order 1638 assault --target 19
    order 1716 assault --target 7
    order 1782 assault --target 9
    order 1836 build-unit --body 1 --unit warship --count 1
    order 1854 assault --target 8
    order 1932 assault --target 10
    order 1992 assault --target 12
    order 2070 assault --target 15
    order 2130 assault --target 16
    order 2208 assault --target 18
    order 2268 send-fleet --origin 1 --target 16 --ships 1 --troops 0
    order 2358 send-fleet --origin 16 --target 18 --ships 2 --troops 1
    order 2364 upgrade --body 1 --infra mining_site
    order 2412 upgrade --body 1 --infra mining_site
    order 2526 assault --target 6
    order 2604 build-unit --body 1 --unit warship --count 1
    order 2610 build-unit --body 1 --unit ground_force --count 1
    finish=2700
fi
"$cli" step -s "$session" --ticks "$((finish-tick))"
"$cli" frame -s "$session" -p 1
echo "Session saved at $session"
