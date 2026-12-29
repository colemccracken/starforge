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
order 54 survey --target 9
order 60 upgrade --body 3 --infra datacenter
order 72 upgrade --body 4 --infra datacenter
order 84 upgrade --body 3 --infra energy_producer
order 90 upgrade --body 4 --infra energy_producer
order 108 start-training
order 168 upgrade --body 1 --infra shipyard_ring
order 174 upgrade --body 1 --infra military_works
order 204 build-unit --body 1 --unit ground_force --count 1
order 234 build-unit --body 1 --unit ground_force --count 1
order 264 build-unit --body 1 --unit ground_force --count 1
order 294 build-unit --body 1 --unit ground_force --count 1
order 324 build-unit --body 1 --unit ground_force --count 1
order 354 build-unit --body 1 --unit ground_force --count 1
order 408 upgrade --body 1 --infra mining_site
order 486 upgrade --body 1 --infra military_works
order 576 build-unit --body 1 --unit warship --count 1
if [[ "$mode" == full ]]; then
    order 582 survey --target 14
    order 588 survey --target 10
    order 594 survey --target 12
    order 600 survey --target 8
    order 606 assault --target 10
    order 612 survey --target 11
    order 618 survey --target 5
    order 624 survey --target 6
    order 630 survey --target 7
    order 636 survey --target 13
    order 642 survey --target 15
    order 660 build-unit --body 1 --unit warship --count 1
    order 744 build-unit --body 1 --unit warship --count 1
    order 756 assault --target 5
    order 828 build-unit --body 1 --unit warship --count 1
    order 912 assault --target 6
    order 918 build-unit --body 1 --unit warship --count 1
    order 996 build-unit --body 1 --unit warship --count 1
    order 1032 send-fleet --origin 6 --target 1 --ships 1 --troops 6
    order 1086 build-unit --body 1 --unit warship --count 1
    order 1134 assault --target 2
    order 1170 build-unit --body 1 --unit warship --count 1
    order 1290 start-research --track military
    finish=1324
else
    order 582 survey --target 12
    order 588 survey --target 8
    order 594 survey --target 10
    order 600 survey --target 11
    order 606 assault --target 8
    order 612 survey --target 5
    order 618 survey --target 6
    order 624 survey --target 7
    order 630 survey --target 13
    order 660 build-unit --body 1 --unit warship --count 1
    order 744 assault --target 6
    order 750 build-unit --body 1 --unit warship --count 1
    order 816 build-unit --body 1 --unit warship --count 1
    order 882 assault --target 5
    order 906 build-unit --body 1 --unit warship --count 1
    order 990 build-unit --body 1 --unit warship --count 1
    order 1002 assault --target 10
    order 1074 build-unit --body 1 --unit warship --count 1
    order 1146 send-fleet --origin 10 --target 1 --ships 1 --troops 6
    order 1158 build-unit --body 1 --unit warship --count 1
    order 1218 assault --target 2
    order 1278 start-research --track military
    finish=1403
fi
"$cli" step -s "$session" --ticks "$((finish-tick))"
"$cli" frame -s "$session" -p 1
echo "Session saved at $session"
