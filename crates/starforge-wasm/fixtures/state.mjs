// The only interface to the simulation is the same JSON ABI the browser uses.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { groups } from './names.mjs';
import { client } from '../client.mjs';

export const { request, match, call, command, frame, step } = client(new WebAssembly.Module(readFileSync(process.argv[2])));
export const fixtures = new Map();
export const reached = new Map();
let mode, rivals, edited;
export function start(m, r = ['easy']) {
    mode = m;
    rivals = m === 'opening' ? [] : r;
    edited = false;
    call({ op: 'new_game', mode, seed: 42, ...(m === 'opening' ? {} : { rivals }) });
}
export const snapshot = () => call({ op: 'save' }).snapshot;
export const restore = (snapshot) => call({ op: 'load', snapshot });
export function edit(fn) {
    // An engine RNG state can exceed Number.MAX_SAFE_INTEGER. Keep its source digits
    // when editing other fields. The saved game continues from the exact same RNG.
    const s = JSON.parse(snapshot(), (key, value, context) =>
        typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value)
            ? JSON.rawJSON(context.source)
            : value,
    );
    fn(s);
    restore(JSON.stringify(s));
    edited = true;
}
export const preview = (command) => call({ op: 'preview', command }).preview;
export const body = (id, f = frame()) => f.bodies.find((b) => b.id === id);
export const row = (b, kind) => b?.infrastructure?.find((i) => i.kind === kind);
export const loc = (s, id) => s.state.locations.find((l) => l.location_id === id);
export const player = (s, id) => s.state.players.find((p) => p.player_id === id);
export const home = (s, id) => s.state.locations.find((l) => l.homeworld_of === id);
export const forces = (ships, troops) => ({ ships, troops });
export const viewHome = (f = frame()) => f.bodies.find((b) => b.is_home);
export function until(test, limit, increment = 1) {
    const end = frame().tick + limit;
    let f = frame();
    while (!test(f)) {
        assert.ok(f.tick < end && !f.match.outcome, `Condition timed out at ${f.tick}: ${test}`);
        step(Math.min(increment, end - f.tick));
        f = frame();
    }
    return f;
}
export function see(s, p, id) {
    const seen = player(s, p).visibility.surveyed_location_ids;
    if (!seen.includes(id)) seen.push(id);
    seen.sort((a, b) => a - b);
}
export function level(l, kind, tier) {
    l.infrastructure = l.infrastructure.filter((i) => i.kind !== kind);
    if (tier) l.infrastructure.push({ kind, tier, wear: 0, condition: 'Operational' });
}
export function settle(s, l, owner) {
    l.controller = owner;
    l.territory = 'Owned';
    l.relay_status = 'Connected';
    l.hostile_remnant = null;
    see(s, owner, l.location_id);
}
export function stock(l, common = 5000, volatiles = 4000, rare = 4000) {
    l.stockpiles = { common_materials: common, volatiles, rare_materials: rare };
}
export function cut(s, l) {
    l.relay_status = 'Disconnected';
    l.relay_restore_at = s.state.tick_id + s.config.balance.skirmish.conflict.cut_ticks;
}
export function siege(s, l, attacker, ships, troops, remaining) {
    const hold = s.config.balance.skirmish.war.hold;
    l.military.siege = {
        attacker,
        forces: forces(ships, troops),
        capture_at: remaining ? s.state.tick_id + remaining : null,
        hold_ticks: remaining ? hold : null,
    };
}
export function transit(s, kind, from, to, remaining, payload = {}) {
    const now = s.state.tick_id;
    const id = Math.max(0, ...s.state.transits.map((t) => t.transit_id)) + 1;
    s.state.transits.push({
        kind,
        transit_id: id,
        player_id: from.controller,
        origin_id: from.location_id,
        destination_id: to.location_id,
        depart_tick: Math.max(1, now - 60),
        eta_tick: now + remaining,
        forces: null,
        ...payload,
    });
    s.state.transits.sort((a, b) => a.eta_tick - b.eta_tick || a.transit_id - b.transit_id);
}
export function established(s, tier = 2) {
    s.state.tick_id = 1600;
    for (const p of s.state.players) {
        const h = home(s, p.player_id);
        p.model_tier = tier;
        stock(h);
        const max = tier > 1 ? 5 : 2;
        level(h, 'Datacenter', max);
        level(h, 'EnergyProducer', max);
        if (tier > 1) {
            level(h, 'ShipyardRing', 2);
            level(h, 'MilitaryWorks', 2);
        }
    }
}
// Assert against the reloaded frame and preserve the exact save bytes, including its event cursor.
// Terminal fixtures exercise the engine's normal no-op step on a closed seat.
export function record(name, focus, note, test) {
    const save = snapshot();
    restore(save);
    const f = frame();
    assert.equal(f.match.mode, mode, name);
    assert.equal(f.players.length, rivals.length + 1, name);
    assert.ok(focus === null || body(focus, f), name);
    assert.ok(test(f, body(focus, f)), `${name} at ${f.tick}: ${note}\n${test}`);
    step(30);
    assert.ok(!fixtures.has(name), name);
    const group = Object.keys(groups).find((group) => Object.hasOwn(groups[group], name));
    assert.ok(group, name);
    fixtures.set(name, {
        name,
        group,
        label: groups[group][name],
        note,
        mode,
        rivals,
        focus,
        tick: f.tick,
        snapshot: save,
    });
    reached.set(name, edited ? 'edited' : 'played');
    restore(save);
}
export function outcome(name, winner, path, focus = null) {
    const f = frame();
    const worlds = f.players.find((p) => p.id === winner).worlds;
    record(
        name,
        focus,
        `Seat ${winner} wins by ${path} at tick ${f.tick} with ${worlds} ${worlds === 1 ? 'world' : 'worlds'}.`,
        (f) => f.match.outcome?.winner_id === winner && f.match.outcome.path === path,
    );
}
