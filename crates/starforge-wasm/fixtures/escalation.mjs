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
    stock,
    level,
    home,
    loc,
    cut,
    transit,
    siege,
    established,
    snapshot,
    restore,
    preview,
    forces,
} from './state.mjs';
import { warBase } from './war.mjs';

function armed() {
    warBase('full');
    edit((s) => {
        for (const p of s.state.players) {
            p.model_tier = 4;
            p.research.levels = { military: 4 };
            const h = home(s, p.player_id);
            level(h, 'Datacenter', 4);
            level(h, 'EnergyProducer', 4);
            level(h, 'StrategicArsenal', 3);
            h.friction.warheads = 6;
        }
        loc(s, 3).military.forces = forces(0, 2);
        level(loc(s, 3), 'DefenseLattice', 2);
        level(loc(s, 3), 'MiningSite', 1);
    });
}
const shot = (target, count, y = 'cripple') => ({
    type: 'launch_strike',
    origin: 1,
    target,
    warheads: count,
    yield: y,
});
function incoming(count, remaining, target = 1) {
    edit((s) => {
        const h = home(s, 2);
        h.friction.warheads -= count;
        transit(s, 'StrategicStrike', h, loc(s, target), remaining, {
            salvo: { yield: 'cripple', warheads: count },
        });
    });
    step(1);
}
function incident(s, l, cascade = false) {
    const i = l.infrastructure.find((i) => i.kind === 'Datacenter');
    i.condition = 'Degraded';
    i.wear = s.config.balance.wear.degraded;
    const id = ++s.state.last_incident;
    l.friction.incident = {
        id,
        family: i.kind,
        cause: 'Wear has accumulated while repairs were deferred.',
        opened: s.state.tick_id,
        deadline: s.state.tick_id + s.config.balance.friction.incident_window,
        cascade,
    };
}
export function escalation() {
    armed();
    const base = snapshot();
    edit((s) => {
        home(s, 1).friction.warheads = 2;
    });
    command({ type: 'build_warhead', body: 1 });
    step(5);
    record(
        'esc-arsenal',
        1,
        'Two warheads are ready and the third has 85 ticks of work left.',
        (_, b) => b.arsenal.warheads === 2 && b.arsenal.remaining_ticks === 85,
    );
    restore(base);
    record(
        'esc-compose',
        3,
        'Two warheads are intercepted and one lands in a three-warhead cripple salvo.',
        (_, b) => b.strike.cripple.enabled && preview(shot(b.id, 3)).forecast.landing === 1,
    );
    edit((s) => {
        home(s, 1).friction.warheads = 3;
        loc(s, 3).military.forces = forces(2, 2);
        level(loc(s, 3), 'MilitaryWorks', 1);
    });
    record(
        'esc-compose-stopped',
        3,
        'Four interceptions exceed the three warheads in the arsenal.',
        (_, b) => b.strike.cripple.warheads_needed === 5 && preview(shot(3, 3)).forecast.landing === 0,
    );
    restore(base);
    command({ type: 'survey', target: 2 });
    until((f) => body(2, f).strike?.cripple?.stale, 150);
    record(
        'esc-compose-stale',
        2,
        'The rival home is outside sensor range and its strike forecast uses an old survey.',
        (_, b) => !b.in_sensor_range && b.strike.cripple.stale,
    );
    restore(base);
    record(
        'esc-compose-destroy',
        3,
        'Four destroying warheads against two interceptions can permanently destroy the colony.',
        (_, b) =>
            b.strike.destroy.enabled &&
            b.strike.destroy.warheads_needed === 4 &&
            preview(shot(3, 4, 'destroy')).forecast.landing === 2,
    );
    command(shot(3, 3));
    record('esc-salvo-out', 3, 'Your three-warhead crippling salvo is in flight to the rival colony.', (f) =>
        f.transits.some((t) => t.kind === 'strike' && t.owner === 'you' && t.strike.warheads === 3),
    );
    restore(base);
    command(shot(3, 5, 'destroy'));
    step(frame().transits.find((t) => t.kind === 'strike').arrive_tick - frame().tick);
    record(
        'esc-destroyed',
        3,
        'Two warheads landed this tick and permanently destroyed the rival colony.',
        (f, b) =>
            b.destroyed &&
            b.last_salvo?.result === 'destroyed' &&
            b.last_salvo.landed === 2 &&
            b.last_salvo.tick === f.tick,
    );
    step(240);
    record(
        'esc-dead',
        3,
        'The world remains destroyed and unclaimable 240 ticks after impact.',
        (f, b) => b.destroyed && b.claim === null && f.tick - b.last_salvo.tick === 240,
    );
    restore(base);
    edit((s) => {
        level(home(s, 1), 'DefenseLattice', 2);
        level(home(s, 1), 'MilitaryWorks', 0);
        home(s, 1).military.forces = forces(0, 2);
    });
    incoming(3, 80);
    record(
        'esc-salvo-in',
        1,
        'A three-warhead salvo is 79 ticks out. A lattice upgrade and two new warships can finish before impact.',
        (f, b) => {
            const t = f.transits.find((t) => t.kind === 'strike' && t.owner === 'rival');
            const lattice = row(b, 'defense_lattice').upgrade;
            const unit = preview({ type: 'build_unit', body: b.id, unit: 'warship', count: 2 });
            return (
                t &&
                t.strike.warheads === 3 &&
                b.interception === 2 &&
                lattice.enabled &&
                unit.enabled &&
                Math.max(lattice.ticks, unit.ticks) < t.arrive_tick - f.tick
            );
        },
    );
    restore(base);
    edit((s) => {
        const l = loc(s, 10);
        level(l, 'MiningSite', 1);
        level(l, 'EnergyProducer', 1);
        l.military.forces = forces(1, 2);
    });
    incoming(2, 4, 10);
    record(
        'esc-salvo-in-late',
        10,
        'Two rival warheads arrive in three ticks, before new defences can finish.',
        (f, b) =>
            f.transits.some(
                (t) =>
                    t.kind === 'strike' &&
                    t.owner === 'rival' &&
                    t.destination === b.id &&
                    t.arrive_tick - f.tick === 3,
            ) &&
            b.interception === 0 &&
            row(b, 'defense_lattice').upgrade.ticks > 3,
    );
    step(3);
    record(
        'esc-crippled',
        10,
        'Two warheads crippled the colony this tick. Its one ship is gone and one of two troops survives.',
        (f, b) =>
            b.crippled &&
            b.last_salvo?.result === 'crippled' &&
            b.last_salvo.tick === f.tick &&
            b.forces.ships === 0 &&
            b.forces.troops === 1,
    );
    restore(base);
    incoming(2, 3);
    step(2);
    record(
        'esc-intercepted',
        1,
        'Four stationed warships intercept both incoming warheads.',
        (f, b) =>
            b.last_salvo?.result === 'stopped' &&
            b.last_salvo.intercepted === 2 &&
            b.last_salvo.tick === f.tick,
    );
    restore(base);
    edit((s) => {
        const l = loc(s, 10);
        stock(l, 400, 200, 200);
        level(l, 'MiningSite', 1);
        cut(s, l);
    });
    command({ type: 'upgrade', body: 10, infra: 'military_works' });
    step(2);
    record(
        'fr-cutoff',
        10,
        'The cut colony pays locally for military works with four build ticks remaining.',
        (_, b) =>
            b.disconnected &&
            b.local_stock.common > 0 &&
            row(b, 'military_works').project?.remaining_ticks === 4,
    );
    restore(base);
    edit((s) => {
        level(loc(s, 10), 'Datacenter', 2);
        level(loc(s, 10), 'EnergyProducer', 2);
        incident(s, home(s, 1), true);
    });
    record('fr-incident', 1, 'A cooling failure offers two responses before the 24-tick deadline.', (f, b) =>
        f.incidents.some(
            (i) =>
                i.body === b.id &&
                i.responses.length === 2 &&
                i.remaining_ticks === 24 &&
                i.agent_response_ticks === null,
        ),
    );
    const fault = snapshot();
    command({ type: 'respond_incident', incident: frame().incidents[0].id, response: 'continue' });
    record(
        'fr-outage',
        1,
        'Continuing through a cooling failure caused a 36-tick datacenter outage.',
        (f, b) =>
            !f.incidents.length &&
            row(b, 'datacenter').condition === 'offline' &&
            row(b, 'datacenter').outage_ticks === 36,
    );
    restore(fault);
    command({ type: 'deploy_agent', agent: 'maintenance_overseer' });
    step(2);
    record(
        'fr-incident-agent',
        1,
        'The active Maintenance Overseer answers the cooling failure in two ticks.',
        (f) => f.incidents.some((i) => i.agent_response_ticks === 2),
    );
    restore(base);
    command(shot(3, 3));
    edit((s) => {
        siege(s, loc(s, 10), 2, 2, 0, null);
        incident(s, home(s, 1));
    });
    record(
        'fr-combined',
        10,
        'A rival blockades one colony, a cooling failure needs attention elsewhere, and your three-warhead salvo is in flight.',
        (f, b) =>
            b.contest?.stage === 'blockade' &&
            f.incidents.some((i) => i.body !== b.id) &&
            f.transits.some((t) => t.owner === 'you' && t.strike?.warheads === 3),
    );
    restore(base);
    edit((s) => {
        level(home(s, 1), 'DefenseLattice', 2);
        level(home(s, 1), 'ComputePlatform', 2);
        home(s, 1).military.forces = forces(2, 4);
    });
    command({ type: 'build_unit', unit: 'warship', body: 1, count: 2 });
    record(
        'card-home',
        1,
        'The homeworld fills three berths and has an arsenal, both factories, two stationed ships and two more queued.',
        (_, b) =>
            b.orbital_slots.used === 3 &&
            b.arsenal &&
            b.forces.ships === 2 &&
            b.units.some((u) => u.queued === 2) &&
            row(b, 'military_works').level > 0,
    );
}
export function mining() {
    start('full');
    command({ type: 'survey', target: 3 });
    until((f) => body(3, f).claim?.enabled, 50);
    record(
        'card-neutral',
        3,
        'The surveyed neutral moon has an enabled colony package.',
        (_, b) => b.intel === 'surveyed' && b.owner === null && b.claim.enabled,
    );
    start('full');
    edit((s) => {
        established(s);
        // Recycle the original home mine: its off-focus income alone would yield rare.
        level(home(s, 1), 'MiningSite', 0);
        stock(home(s, 1), 900, 240, 4);
        const l = loc(s, 10);
        settle(s, l, 1);
        stock(l, 0, 0, 0);
        level(l, 'MiningSite', 1);
        l.mining_focus = 'common';
    });
    step(1);
    record(
        'mine-choice',
        10,
        'Four rare remain. The volcanic mine works common, while its high rare deposit could supply rare.',
        (f, b) =>
            b.traits.yields.rare === 'high' &&
            b.mining.some((m) => m.material === 'common' && m.active) &&
            f.income.rare === 0 &&
            f.stockpiles.rare === 4,
    );
    command({ type: 'set_mining', body: 10, material: 'rare' });
    step(3);
    record(
        'mine-retooling',
        10,
        'The mine produces nothing for seven more ticks while it switches to rare.',
        (_, b) =>
            b.retooling_ticks === 7 &&
            Object.values(b.output.income).every((n) => n === 0) &&
            b.mining.find((m) => m.material === 'rare').active,
    );
}
