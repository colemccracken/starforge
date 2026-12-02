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
assert.deepEqual(frame().compute, {energy:100,capacity:80,limiter:'capacity',throughput:80,upkeep:10,training:0,agents:0,research:0,free:70});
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
function modelMatch(mode, mind) {
    call({op:'new_game', seed:42, mode});
    let deployed = false, researched = false, ascended = false;
    let eventIndex = 0;
    let result;
    while (true) {
        const f = frame(eventIndex);
        eventIndex = f.next_event_index;
        assert.equal(f.opening, null);
        assert.equal(f.match.mode, mode);
        researched ||= f.events.some(e => e.kind === 'research_completed');
        ascended ||= f.events.some(e => e.kind === 'ascension_started');
        assert.equal(f.compute.throughput, f.compute.upkeep + f.compute.training + f.compute.agents + f.compute.research + f.compute.free);
        if (f.match.outcome) {
            result = f.match.outcome;
            break;
        }
        assert.ok(f.tick < 3600, 'skirmish timed out');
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
        else if (mind && !deployed && f.agents.find(a => a.kind === 'economic_optimizer')?.deploy.enabled) {
            command({type:'deploy_agent',agent:'economic_optimizer'}); deployed = true;
        }
        else if (mind && !researched && f.research?.tracks.find(t => t.kind === 'datacenter_systems')?.next?.enabled)
            command({type:'start_research',track:'datacenter_systems'});
        else if (f.training_option?.enabled) command({type:'start_training'});
        else if (f.model.tier >= 2 && owned.find(b => b.is_home).infrastructure.some(i => i.kind === 'datacenter' && i.upgrade?.enabled))
            command({type:'upgrade',body:owned.find(b => b.is_home).id, infra:'datacenter'});
        else if (f.model.tier === 4 && !f.training && !f.training_option.site && infrastructure.some(({i}) => i.kind === 'ascension_complex' && i.upgrade?.enabled))
            command({type:'upgrade', body:infrastructure.find(({i}) => i.kind === 'ascension_complex' && i.upgrade?.enabled).b.id, infra:'ascension_complex'});
        else if (f.training_option?.blockers.every(b => b.startsWith('Not enough '))) {
            // Bank the quoted setup cost once the compute and development gates are met.
        }
        else if (f.training?.target_tier === 2 && owned.length >= 3 && owned.find(b => b.is_home).infrastructure.some(i => i.kind === 'mining_site' && i.level < 3 && i.upgrade?.enabled))
            command({type:'upgrade',body:owned.find(b => b.is_home).id,infra:'mining_site'});
        else if (upgrade && (!f.training || owned.length >= 4) && (f.training || f.compute.free < f.training_option.required_throughput))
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
    assert.ok(result.tick >= 690, 'Strategic rush finished too early');
    assert.equal(step(100), result.tick);
    if (mind) assert.ok(deployed && researched, 'the human must deploy and complete research');
    if (mode === 'full') assert.ok(ascended && frame().model.tier === 5);
    console.log(`ABI ${mode} (agents and research: ${mind}): model win at tick ${result.tick}.`);
}
modelMatch('skirmish', false);

// A single raid during Analytical. Replay the same position without the raid to
// measure how much time the defender loses, including its ordinary repair policy.
call({op:'new_game', seed:42, mode:'skirmish'});
const district = frame().bodies;
const rivalMoon = district.find(b => b.kind === 'moon' && b.orbit.parent !== district.find(h => h.is_home).id).id;
command({type:'survey', target:rivalMoon});
let raidFrame = frame();
while (!raidFrame.rival.training || !raidFrame.bodies.find(b => b.id === rivalMoon).raid?.enabled) {
    assert.ok(raidFrame.tick < 700, 'no surveyed raid target during training');
    step(1);
    raidFrame = frame(raidFrame.next_event_index);
}
const raidTarget = raidFrame.bodies.find(b => b.id === rivalMoon);
const control = call({op:'save'}).snapshot;
command({type:'raid', target:raidTarget.id});
step(raidTarget.raid.ticks);
let attacked = frame();
assert.ok(attacked.events.some(e => e.kind === 'relay_cut' && e.body === raidTarget.id));
const cutTick = attacked.tick;
const finishRun = () => {
    while (frame().rival.model.tier === 1) {
        assert.ok(frame().tick < 1400);
        step(1);
    }
    return frame().tick;
};
const disrupted = finishRun();
call({op:'load',snapshot:control});
const uninterrupted = finishRun();
assert.ok(disrupted - uninterrupted >= 20 && disrupted - uninterrupted <= 60);
console.log(`ABI raid cut ${raidTarget.name} at tick ${cutTick}. Easy reached Analytical at ${disrupted}, compared with ${uninterrupted} without the raid.`);

// Build from ordinary claims and pooled materials, survey the rival hub and
// commit the force shown in its assault option.
call({op:'new_game',seed:42,mode:'skirmish'});
const sky = frame().bodies;
const homeOrbit = sky.find(b => b.is_home).orbit.radius;
const oppositePlanet = sky.find(b => b.survey && b.kind === 'habitable_planet' && b.orbit.radius === homeOrbit);
command({type:'survey',target:oppositePlanet.id});
let conquest;
let cursorWar = 0;
while (true) {
    const f = frame(cursorWar);
    cursorWar = f.next_event_index;
    if (f.match.outcome) { conquest = f.match.outcome; break; }
    assert.ok(f.tick < 2400, 'conquest timed out');
    const owned = f.bodies.filter(b => b.owner === 'you');
    const works = owned.flatMap(b => b.infrastructure.filter(i => i.kind === 'military_works' && i.upgrade?.enabled)
        .map(i => ({b, i}))).sort((a,b) => a.i.level-b.i.level || a.b.id-b.b.id)[0];
    const hub = f.bodies.find(b => b.id === f.rival.home);
    const a = hub?.assault;
    const inFlight = f.transits.some(t => t.owner === 'you' && t.kind === 'assault');
    const nearest = action => f.bodies.filter(b => b[action]?.enabled)
        .sort((a,b) => a[action].ticks - b[action].ticks)[0];
    const claim = nearest('claim'), survey = nearest('survey');
    if (a?.enabled && a.strength > a.defence) command({type:'assault',target:hub.id});
    else if (!inFlight && works && (!a || a.strength <= a.defence)) command({type:'upgrade',body:works.b.id,infra:works.i.kind});
    else if (claim) command({type:'claim',target:claim.id});
    else if (survey) command({type:'survey',target:survey.id});
    else {
        const bestMine = owned.flatMap(b => b.infrastructure.filter(i => i.kind === 'mining_site' && i.upgrade?.enabled)
            .map(i => ({b,i}))).sort((a,b) => a.i.level-b.i.level)[0];
        if (bestMine && f.stockpiles.common >= 4000) command({type:'upgrade',body:bestMine.b.id,infra:'mining_site'});
    }
    step(6);
}
assert.equal(conquest.winner,'you');
assert.equal(conquest.path,'conquest');
assert.ok(conquest.tick >= 690, `conquest rush finished too early at ${conquest.tick}`);
assert.equal(step(100),conquest.tick);
assert.ok(frame().events.some(e => e.kind === 'world_captured' && e.body === oppositePlanet.id));
console.log(`ABI conquest: captured the easy rival's command nexus at tick ${conquest.tick}.`);

modelMatch('skirmish', true);
modelMatch('full', true);
