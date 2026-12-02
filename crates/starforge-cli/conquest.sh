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
order 42 upgrade --body 1 --infra datacenter
order 78 upgrade --body 1 --infra energy_producer
order 102 survey --target 3
order 120 claim --target 3
order 126 survey --target 4
order 144 upgrade --body 3 --infra datacenter
order 150 claim --target 4
order 156 survey --target 9
order 174 upgrade --body 3 --infra energy_producer
order 180 upgrade --body 4 --infra energy_producer
order 210 start-training
order 264 upgrade --body 1 --infra mining_site
order 324 upgrade --body 1 --infra mining_site
order 450 upgrade --body 1 --infra shipyard_ring
order 456 upgrade --body 1 --infra military_works
order 480 build-unit --body 1 --unit ground_force --count 1
order 486 build-unit --body 1 --unit ground_force --count 1
order 498 build-unit --body 1 --unit ground_force --count 1
order 510 build-unit --body 1 --unit ground_force --count 1
order 528 build-unit --body 1 --unit ground_force --count 1
order 540 build-unit --body 1 --unit ground_force --count 1
order 582 build-unit --body 1 --unit warship --count 1
order 624 build-unit --body 1 --unit warship --count 1
order 666 build-unit --body 1 --unit warship --count 1
"$cli" step -s "$session" --ticks "$((696-tick))"
tick=696
"$cli" preview -s "$session" -p 1 --command '{"type":"assault","target":2}'
order 696 assault --target 2
"$cli" step -s "$session" --ticks 550
"$cli" frame -s "$session" -p 1
echo "Session saved at $session"
