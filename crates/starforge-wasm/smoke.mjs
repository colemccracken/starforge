// Exercise the same buffers and JSON messages as the browser, with no imports.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const module = new WebAssembly.Module(readFileSync(process.argv[2] ?? process.env.STARFORGE_WASM));
assert.deepEqual(WebAssembly.Module.imports(module), []);
assert.deepEqual(WebAssembly.Module.exports(module).map(e => [e.name, e.kind]).sort(), [
    ['memory', 'memory'], ['sf_alloc', 'function'], ['sf_call', 'function'],
    ['sf_free', 'function'], ['sf_last_len', 'function'],
]);
const {memory, sf_alloc, sf_call, sf_free, sf_last_len} = new WebAssembly.Instance(module, {}).exports;
function callRaw(bytes) {
    const ptr = sf_alloc(bytes.length);
    assert.ok(ptr);
    new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
    const result = sf_call(ptr, bytes.length);
    const length = sf_last_len();
    try {
        return JSON.parse(new TextDecoder().decode(new Uint8Array(memory.buffer, result, length)));
    } finally {
        sf_free(result, length);
        sf_free(ptr, bytes.length);
    }
}
function call(request) {
    const response = callRaw(new TextEncoder().encode(JSON.stringify(request)));
    assert.equal(response.ok, true, response.message);
    return response;
}
const frame = (events_from = 0) => call({op:'frame', events_from}).frame;
const command = command => call({op:'command', command});
const step = ticks => call({op:'step', ticks}).tick;

assert.equal(callRaw(new Uint8Array([255])).ok, false);
call({op:'new_game', seed:42});
assert.equal(frame().compute.free, 30);
command({type:'survey', target:4});
assert.equal(frame().transits[0].arrive_tick, 17);
assert.equal(step(17), 17);
assert.equal(frame().bodies[3].traits.energy_potential, 'high');
command({type:'claim', target:4});
assert.equal(step(20), 37);
assert.equal(frame().bodies[3].connected, true);
step(13);
command({type:'upgrade',body:1,infra:'datacenter'});
step(20);
command({type:'upgrade',body:4,infra:'energy_producer'});
step(14);
assert.equal(frame().compute.limiter, 'energy');
assert.equal(frame().compute.throughput, 40);
step(6);
assert.deepEqual(frame().compute, {energy:100,capacity:80,limiter:'capacity',throughput:80,upkeep:10,training:0,free:70});
command({type:'start_training'});
assert.equal(frame().compute.training, 60);
step(60);
const {snapshot} = call({op:'save'});
const cursor = frame().next_event_index;
step(60);
const final = frame(cursor);
assert.equal(final.opening.finished, true);
assert.equal(final.tick, 210);
assert.equal(final.model.tier_name, 'Analytical');
assert.deepEqual(final.events.map(e => e.kind), ['training_completed']);
call({op:'load', snapshot});
step(60);
assert.deepEqual(frame(cursor), final);
for (const e of frame().events) console.log(`t=${e.tick}  ${e.text}`);
console.log('ABI, save/load continuation and opening complete at tick 210.');

// Script a human seat through the public ABI. Choose only orders offered in its frame.
call({op:'new_game', seed:42, mode:'skirmish'});
let eventIndex = 0;
let result;
while (true) {
    const f = frame(eventIndex);
    eventIndex = f.next_event_index;
    assert.equal(f.opening, null);
    assert.equal(f.match.mode, 'skirmish');
    if (f.match.outcome) {
        result = f.match.outcome;
        break;
    }
    assert.ok(f.tick < 2400, 'skirmish timed out');
    const owned = f.bodies.filter(b => b.owner === 'you');
    const infrastructure = owned.flatMap(b => b.infrastructure.map(i => ({b, i})));
    const repair = infrastructure.find(({i}) => i.repair?.enabled && i.condition === 'offline');
    const limiter = f.compute.energy < f.compute.capacity ? 'energy_producer' : 'datacenter';
    const upgrade = infrastructure.filter(({i}) => i.kind === limiter && i.upgrade?.enabled)
        .sort((a, b) => a.i.level - b.i.level || b.i.effect.next - a.i.effect.next)[0];
    const scarce = b => ['gas_giant','asteroid_cluster'].includes(b.kind) && !owned.some(o => o.kind === b.kind);
    const choose = kind => f.bodies.filter(b => b[kind]?.enabled).sort((a, b) =>
        Number(scarce(b)) - Number(scarce(a)) || a[kind].ticks - b[kind].ticks)[0];
    const claim = choose('claim'), pacify = choose('pacify'), survey = choose('survey');
    if (repair) command({type:'repair', body:repair.b.id, infra:repair.i.kind});
    else if (f.training_option?.enabled) command({type:'start_training'});
    else if (upgrade && (!f.training || owned.length >= 4))
        command({type:'upgrade', body:upgrade.b.id, infra:limiter});
    else if (claim) command({type:'claim',target:claim.id});
    else if (pacify) command({type:'pacify',target:pacify.id});
    else if (survey) command({type:'survey',target:survey.id});
    else {
        const mine = infrastructure.find(({i}) => i.kind === 'mining_site' && i.upgrade?.enabled);
        if (mine) command({type:'upgrade',body:mine.b.id,infra:mine.i.kind});
    }
    step(6);
}
assert.equal(result.winner, 'you');
assert.equal(result.path, 'model');
assert.equal(step(100), result.tick);
console.log(`ABI skirmish: player 1 beat the easy rival at tick ${result.tick}.`);
