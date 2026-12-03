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
order 54 survey --target 7
order 60 upgrade --body 3 --infra datacenter
order 72 upgrade --body 4 --infra datacenter
order 84 upgrade --body 3 --infra energy_producer
order 90 upgrade --body 4 --infra energy_producer
order 108 start-training
order 120 upgrade --body 1 --infra mining_site
order 192 upgrade --body 1 --infra mining_site
order 348 upgrade --body 1 --infra shipyard_ring
order 354 upgrade --body 1 --infra military_works
order 372 build-unit --body 1 --unit warship --count 1
order 378 build-unit --body 1 --unit warship --count 1
order 396 build-unit --body 1 --unit ground_force --count 1
order 408 build-unit --body 1 --unit ground_force --count 1
order 426 build-unit --body 1 --unit ground_force --count 1
order 438 build-unit --body 1 --unit ground_force --count 1
order 456 build-unit --body 1 --unit ground_force --count 1
order 468 build-unit --body 1 --unit ground_force --count 1
order 510 build-unit --body 1 --unit warship --count 1
order 552 build-unit --body 1 --unit warship --count 1
"$cli" step -s "$session" --ticks "$((570-tick))"
tick=570
"$cli" preview -s "$session" -p 1 --command '{"type":"assault","target":2}'
order 570 assault --target 2
"$cli" step -s "$session" --ticks 550
"$cli" frame -s "$session" -p 1
echo "Session saved at $session"
