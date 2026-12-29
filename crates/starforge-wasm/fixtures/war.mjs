import assert from 'node:assert/strict';
import {
    start,
    step,
    command,
    frame,
    record,
    edit,
    body,
    row,
    until,
    settle,
    see,
    level,
    home,
    loc,
    siege,
    transit,
    established,
    outcome,
    snapshot,
    restore,
    preview,
    forces,
} from './state.mjs';

const send = (origin, target, ships, troops) => ({ type: 'send_fleet', origin, target, ships, troops });
export function warBase(mode = 'skirmish', owner = 2) {
    start(mode);
    edit((s) => {
        established(s);
        for (const [id, p] of [
            [3, owner],
            [10, 1],
        ])
            settle(s, loc(s, id), p);
        for (const p of [1, 2]) for (const id of [1, 3, 10]) see(s, p, id);
        loc(s, 1).military.forces = forces(4, 6);
        loc(s, 3).military.forces = forces(1, 2);
    });
    step(1);
}
function engage(owner, ships, troops, defShips, defTroops, defence, target = 3, relief = false) {
    warBase('skirmish', owner);
    edit((s) => {
        const l = loc(s, target);
        // Start just after a bot decision so the first two volleys use the opening stances.
        const cadence = s.config.balance.skirmish.reaction_ticks;
        s.state.tick_id += cadence - (s.state.tick_id % cadence);
        see(s, 1, target);
        level(l, 'MilitaryWorks', 0);
        level(l, 'MiningSite', 1);
        l.military.forces = forces(defShips, defTroops);
        for (const k of defence) level(l, k, k === 'DefenseLattice' ? 2 : 1);
        const attacker = relief ? 1 : 3 - owner;
        if (relief) siege(s, l, 2, 4, 3, 70);
        const origin = relief ? loc(s, 3) : home(s, attacker);
        origin.military.forces = forces(0, 0);
        transit(s, 'Fleet', origin, l, 1, { forces: forces(ships, troops) });
    });
    step(1);
}
function battle(name, stage, attacker, rounds, target = 3) {
    until((f) => body(target, f).contest?.stage === stage && body(target, f).contest.engagement.rounds === rounds, 60);
    const e = body(target).contest.engagement;
    const winner = name === 'war-battle-relief' ? 'attacker' : 'defender';
    const units = e.stage === 'orbit' ? 'ships' : 'troops';
    let note = `After ${rounds} ${e.stage} ${rounds === 1 ? 'round' : 'rounds'}, ${e.attacker.units} ${units} face ${e.defender.units} with ${e.defender.fixed} fixed defence. The ${winner} wins in ${e.forecast.ticks} more ticks at Steady.`;
    if (name === 'war-battle-orbit') {
        const steady = snapshot();
        command({ type: 'set_stance', body: target, stance: 'press' });
        const press = body(target).contest.engagement.forecast;
        assert.equal(press.winner, 'attacker');
        note += ` Press wins in ${press.ticks} ticks.`;
        restore(steady);
    }
    record(
        name,
        target,
        note,
        (_, b) =>
            b.contest?.stage === stage &&
            b.contest.attacker === attacker &&
            b.contest.engagement.rounds === rounds &&
            b.contest.engagement.forecast.winner === winner &&
            b.contest.engagement.attacker.stance === 'steady' &&
            b.contest.engagement.defender.stance === 'steady' &&
            (name !== 'war-battle-relief' || b.contest.remaining_ticks > 0),
    );
}
export function war() {
    warBase();
    const base = snapshot();
    command({ type: 'build_unit', body: 1, unit: 'warship', count: 2 });
    command({ type: 'build_unit', body: 1, unit: 'ground_force', count: 2 });
    step(5);
    record(
        'war-building',
        1,
        'Two warships and two ground forces share the home production queue.',
        (_, b) => b.units.length === 2 && b.units.every((u) => u.queued === 2),
    );
    restore(base);
    record(
        'sk-hostile',
        3,
        'Both the raid and the assault can be ordered against the surveyed rival colony.',
        (_, b) => b.owner === 'rival' && b.raid?.enabled && b.assault?.enabled,
    );
    record(
        'war-compose-win',
        3,
        'Four warships and six troops can capture this colony on landing.',
        (_, b) => {
            const { result, hold_ticks } = preview(send(1, b.id, 4, 6)).forecast;
            return result === 'capture' && hold_ticks === null && b.assault.enabled;
        },
    );
    edit((s) => {
        loc(s, 3).military.forces = forces(5, 5);
        level(loc(s, 3), 'DefenseLattice', 2);
    });
    record(
        'war-compose-lose',
        3,
        'The colony repels four warships and their six embarked troops in orbit.',
        (_, b) =>
            b.assault.forecast.result === 'repelled_in_orbit' &&
            preview(send(1, b.id, 4, 6)).forecast.result === 'repelled_in_orbit',
    );
    restore(base);
    command({ type: 'survey', target: 2 });
    until((f) => body(2, f).assault?.forecast?.stale, 100);
    record(
        'war-compose-stale',
        2,
        'The rival home is outside sensor coverage. The assault forecast uses the last survey.',
        (_, b) => !b.in_sensor_range && b.assault.forecast.stale,
    );
    restore(base);
    command(send(1, 3, 3, 5));
    command(send(1, 10, 1, 1));
    record(
        'war-fleet',
        3,
        'A three-ship attack and a one-ship reinforcement are in flight.',
        (f) =>
            f.transits.filter((t) => t.owner === 'you' && t.kind === 'fleet').length === 2 &&
            f.transits.some((t) => t.destination === 10),
    );
    warBase('skirmish', 1);
    edit((s) => transit(s, 'Fleet', home(s, 2), loc(s, 3), 22, { forces: forces(3, 4) }));
    step(1);
    record('war-incoming', 3, 'A three-ship rival fleet is 21 ticks from the colony.', (f) =>
        f.transits.some((t) => t.owner === 'rival' && t.kind === 'fleet' && t.arrive_tick - f.tick === 21),
    );
    engage(2, 3, 0, 0, 2, []);
    record(
        'war-blockading',
        3,
        'Three of your ships hold the rival relay blockaded.',
        (_, b) =>
            b.contest.attacker === 'you' && b.contest.stage === 'blockade' && b.contest.forces.ships === 3,
    );
    engage(2, 3, 4, 0, 0, [], 2);
    record(
        'war-holding',
        2,
        'Your three ships and four troops have started an 80-tick occupation of the rival homeworld.',
        (_, b) =>
            b.contest.stage === 'hold' && b.contest.attacker === 'you' && b.contest.remaining_ticks === 80,
    );
    engage(2, 3, 4, 0, 0, []);
    record(
        'war-captured',
        3,
        'Your newly captured colony has a degraded mine and 90 ticks of recovery left.',
        (_, b) =>
            b.owner === 'you' && !b.contest && b.pacifying_ticks === 90 && row(b, 'mining_site').condition === 'degraded',
    );
    for (const [mode, name] of [
        ['skirmish', 'war-besieged'],
        ['full', 'card-contested'],
    ]) {
        warBase(mode, 1);
        edit((s) => {
            const l = home(s, 1);
            l.military.forces = forces(0, 0);
            siege(s, l, 2, 2, 3, 70);
        });
        record(
            name,
            1,
            'The rival holds your homeworld with two ships, three troops and 70 occupation ticks left.',
            (_, b) =>
                b.owner === 'you' &&
                b.contest?.attacker === 'rival' &&
                b.contest.stage === 'hold' &&
                b.contest.remaining_ticks === 70,
        );
    }
    warBase('skirmish', 1);
    edit((s) => siege(s, loc(s, 3), 2, 2, 0, null));
    command(send(1, 3, 3, 2));
    step(frame().transits.find((t) => t.kind === 'fleet').arrive_tick - frame().tick - 3);
    record(
        'war-relief',
        3,
        'Three relief ships reach your blockaded colony in three ticks.',
        (f, b) =>
            b.contest.stage === 'blockade' &&
            f.transits.some(
                (t) => t.owner === 'you' && t.destination === b.id && t.arrive_tick - f.tick === 3,
            ),
    );
    engage(2, 9, 4, 5, 3, ['DefenseLattice']);
    battle('war-battle-orbit', 'orbit_battle', 'you', 2);
    engage(2, 5, 5, 1, 4, ['MilitaryWorks']);
    battle('war-battle-surface', 'surface_battle', 'you', 1);
    engage(1, 8, 3, 4, 2, ['DefenseLattice']);
    battle('war-battle-defend', 'orbit_battle', 'rival', 2);
    engage(1, 5, 3, 0, 0, [], 1, true);
    battle('war-battle-relief', 'orbit_battle', 'you', 1, 1);
    engage(2, 4, 2, 1, 4, []);
    until((f) => body(3, f).contest?.stage === 'blockade', 100);
    edit((s) => transit(s, 'Fleet', home(s, 1), loc(s, 3), 1, { forces: forces(1, 5) }));
    step(1);
    record(
        'war-landing-wait',
        3,
        'After a repelled landing, five fresh troops await the landing order.',
        (_, b) =>
            b.contest.stage === 'blockade' && b.contest.options.land.enabled && b.contest.forces.troops === 5,
    );
    for (const [mode, name] of [
        ['skirmish', 'war-slots-full'],
        ['full', 'orbit-full'],
    ]) {
        warBase(mode);
        edit((s) => {
            for (const k of ['DefenseLattice', 'SolarArray']) level(home(s, 1), k, 2);
        });
        record(
            name,
            1,
            'All three home berths are used. Recycling is available and a new orbital family is blocked.',
            (_, b) =>
                b.orbital_slots.used === b.orbital_slots.total &&
                !row(b, 'compute_platform').upgrade.enabled &&
                row(b, 'defense_lattice').recycle.enabled,
        );
        if (mode === 'full') {
            command({ type: 'recycle', body: 1, infra: 'defense_lattice' });
            step(3);
            record(
                'recycle-running',
                1,
                'The lattice teardown has two ticks left and still occupies its berth.',
                (_, b) =>
                    row(b, 'defense_lattice').project?.kind === 'recycle' &&
                    row(b, 'defense_lattice').project.remaining_ticks === 2 &&
                    b.orbital_slots.used === 3,
            );
        }
    }
    start('skirmish', ['aggressor']);
    step(3600);
    for (const name of ['sk-lost-conquest', 'war-lost-conquest']) outcome(name, 2, 'conquest', 1);
    start('skirmish');
    edit((s) => {
        established(s);
        siege(s, home(s, 2), 1, 3, 3, 1);
    });
    step(1);
    for (const name of ['sk-won-conquest', 'war-won-conquest']) outcome(name, 1, 'conquest', 2);
}
