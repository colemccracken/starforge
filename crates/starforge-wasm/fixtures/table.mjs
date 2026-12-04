import {
    start,
    step,
    command,
    frame,
    record,
    edit,
    settle,
    see,
    stock,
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
import { tableRivals } from './progression.mjs';
export function table() {
    start('skirmish', tableRivals);
    const h = frame().bodies.find((b) => b.is_home).id;
    const target = frame().bodies.find((b) => b.orbit.parent === h).id;
    edit((s) => {
        established(s);
        // A surveyed rival colony on our home moon keeps this three-way fight in sensor cover.
        const moon = loc(s, target);
        settle(s, moon, 2);
        see(s, 1, target);
        siege(s, moon, 3, 3, 4, 85);
        home(s, 1).military.forces = forces(6, 8);
        const colony = s.state.locations.find((l) => l.kind === 'VolcanicWorld' && !l.site);
        settle(s, colony, 1);
        transit(s, 'Fleet', home(s, 4), moon, 10, { forces: forces(3, 3) });
        see(s, 4, target);
    });
    step(1);
    const base = snapshot();
    const send = (target, ships, troops) => ({ type: 'send_fleet', origin: h, target, ships, troops });
    command(send(frame().bodies.find((b) => b.owner === 'you' && !b.is_home).id, 2, 2));
    const thirdParty = (f, b) =>
        f.players.length === 4 && b.in_sensor_range && b.owner_id === 2 && b.contest?.attacker_id === 3;
    for (const name of ['tb-midgame', 'tb-table']) {
        record(
            name,
            target,
            'Four seats remain. Seat three occupies seat two’s colony, fleets are in flight, and distant worlds are obscured.',
            (f, b) =>
                thirdParty(f, b) &&
                f.transits.filter((t) => t.kind === 'fleet').length >= 2 &&
                f.bodies.some((b) => b.intel === 'obscured' && !b.in_sensor_range),
        );
    }
    restore(base);
    const assault = send(target, 5, 6);
    record(
        'tb-three-party-compose',
        target,
        'Five ships and six troops can challenge the three escorts of another rival’s occupation.',
        (f, b) =>
            thirdParty(f, b) && preview(assault).enabled && preview(assault).forecast.orbit.defence === 30,
    );
    command(assault);
    record(
        'tb-three-party',
        target,
        'Your five ships and six troops approach a colony owned and besieged by two different rivals.',
        (f, b) =>
            thirdParty(f, b) &&
            f.transits.some((t) => t.owner === 'you' && t.forces?.ships === 5 && t.destination === target),
    );
    restore(base);
    edit((s) => {
        for (const l of s.state.locations.filter((l) => l.controller === 1)) {
            stock(l, 0, 0, 0);
            level(l, 'MiningSite', 0);
        }
        s.state.players[0].treasury = { common_materials: 900, volatiles: 240, rare_materials: 6 };
    });
    step(1);
    record(
        'tb-exchange',
        h,
        'The Analytical exchange can buy rare with common. Six rare remain and rare income is zero.',
        (f) =>
            f.stockpiles.rare === 6 &&
            f.income.rare === 0 &&
            f.exchange.some((o) => o.give === 'common' && o.get === 'rare' && o.enabled),
    );
    start('skirmish', tableRivals);
    record(
        'tb-exchange-closed',
        h,
        'All six exchange offers are closed at Foundation.',
        (f) => f.model.tier === 1 && f.exchange.length === 6 && f.exchange.every((o) => !o.enabled),
    );
    for (const [rivals, name] of [
        [tableRivals, 'tb-defeated'],
        [['standard', 'aggressor'], 'last-world-lost'],
    ]) {
        start('skirmish', rivals);
        let dest;
        edit((s) => {
            established(s);
            const victim = home(s, 2);
            dest = victim.location_id;
            settle(
                s,
                s.state.locations.find((l) => l.orbit.parent === dest),
                1,
            );
            siege(s, victim, 3, 3, 4, 1);
        });
        step(1);
        record(
            name,
            dest,
            'Seat three captures seat two’s last world in sensor range. Seat two is defeated and the other seats survive.',
            (f, b) =>
                b.in_sensor_range &&
                b.owner_id === 3 &&
                f.players.find((p) => p.id === 2).defeated &&
                f.events.some((e) => e.kind === 'player_defeated' && e.actor_id === 2) &&
                f.match.outcome === null,
        );
    }
    start('skirmish', tableRivals);
    edit((s) => {
        established(s);
        siege(s, home(s, 1), 2, 3, 4, 1);
    });
    step(1);
    record(
        'tb-you-defeated',
        h,
        'Your last world falls while three other seats still own worlds.',
        (f) => f.players.find((p) => p.you).defeated && f.players.filter((p) => !p.defeated).length === 3,
    );
    start('skirmish', tableRivals);
    edit((s) => {
        established(s);
        for (const p of [2, 3, 4]) siege(s, home(s, p), 1, 1, 1, p);
    });
    step(4);
    outcome('tb-won-sovereign', 1, 'conquest');
    start('skirmish');
    command({ type: 'survey', target: 5 });
    step(100);
    edit((s) => {
        const l = home(s, 1);
        s.state.players[0].model_tier = 2;
        level(l, 'ShipyardRing', 1);
        level(l, 'MilitaryWorks', 1);
        l.military.forces = forces(4, 6);
    });
    record(
        'tb-unknown',
        5,
        'A rival claimed the surveyed moon out of sight. Your four ships and six troops have an unknown battle forecast.',
        (_, b) =>
            b.owner === 'rival' &&
            !b.in_sensor_range &&
            b.intel === 'surveyed' &&
            b.defence === null &&
            preview({ type: 'send_fleet', origin: 1, target: 5, ships: 4, troops: 6 }).forecast.result ===
                'unknown',
    );
}
