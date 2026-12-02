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
        if(mode==='skirmish' && !mind && f.tick===conquestTick){
            console.log(`Model campaign throughput at tick ${f.tick}: ${f.compute.throughput}; conquest campaign: ${warThroughput}.`);
            assert.ok(f.compute.throughput>warThroughput);
        }
        const owned = f.bodies.filter(b => b.owner === 'you');
        const infrastructure = owned.flatMap(b => b.infrastructure.map(i => ({b, i})));
        const repair = infrastructure.find(({i}) => i.repair?.enabled && i.condition === 'offline');
        const limiter = f.compute.energy < f.compute.capacity ? 'energy_producer' : 'datacenter';
        const upgrade = infrastructure.filter(({i}) => i.kind === limiter && i.upgrade?.enabled)
            .sort((a, b) => a.i.level - b.i.level || b.i.effect.next - a.i.effect.next)[0];
        const scarce = b => ['gas_giant','asteroid_cluster'].includes(b.kind) && !owned.some(o => o.kind === b.kind);
        const choose = kind => f.bodies.filter(b => b[kind]?.enabled && (kind!=='survey' || b.intel!=='surveyed')).sort((a, b) =>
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
        step(conquestTick>f.tick ? Math.min(6,conquestTick-f.tick):6);
    }
    assert.equal(result.winner, 'you');
    assert.equal(result.path, 'model');
    assert.ok(result.tick >= 690, 'Strategic rush finished too early');
    assert.equal(step(100), result.tick);
    if (mind) assert.ok(deployed && researched, 'the human must deploy and complete research');
    if (mode === 'full') assert.ok(ascended && frame().model.tier === 5);
    console.log(`ABI ${mode} (agents and research: ${mind}): model win at tick ${result.tick}.`);
}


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

// Both campaigns pay for their forces from a fresh human seat. The invasion
// timeline can also be replayed with crates/starforge-cli/conquest.sh.
function installation(body, kind) {
    return body.infrastructure?.find(i => i.kind === kind);
}
function upgrade(body, infra) {
    return {type:'upgrade', body:body.id, infra};
}
function openingWarOrder(f, home, hub, owned) {
    const nearest = action => f.bodies
        .filter(b => b[action]?.enabled && (action !== 'survey' || b.intel !== 'surveyed'))
        .sort((a, b) => a[action].ticks - b[action].ticks)[0];
    if (hub.intel !== 'surveyed' && hub.survey?.enabled) return {type:'survey', target:hub.id};
    if (f.training_option?.enabled) return {type:'start_training'};
    if (owned.length < 3) {
        const claim = nearest('claim');
        if (claim) return {type:'claim', target:claim.id};
        const survey = nearest('survey');
        if (survey && !f.transits.some(t => t.owner === 'you' && t.kind === 'survey'))
            return {type:'survey', target:survey.id};
    }
    if (!f.training && f.compute.throughput < 100) {
        const kind = f.compute.capacity <= f.compute.energy ? 'datacenter' : 'energy_producer';
        const site = owned.filter(b => installation(b, kind)?.upgrade?.enabled)
            .sort((a, b) => installation(a, kind).level - installation(b, kind).level)[0];
        if (site) return upgrade(site, kind);
    }
    const mine = installation(home, 'mining_site');
    if (f.training && mine.level < 3 && mine.upgrade?.enabled) return upgrade(home, 'mining_site');
}

function reliefOrder(f, home, owned) {
    const reserve = f.bodies.find(b => b.id === 3);
    const occupation = owned.find(b => b.contest?.attacker === 'rival' && b.contest.stage === 'hold');
    const fleet = (origin, target) => ({type:'send_fleet', origin:origin.id, target:target.id, ...origin.forces});
    if (reserve.intel === 'owned' && reserve.forces.ships && reserve.forces.troops) {
        if (occupation && occupation.id !== reserve.id) {
            const order = fleet(reserve, occupation);
            const plan = call({op:'preview', command:order}).preview;
            if (plan.enabled && plan.forecast?.result === 'occupation') return order;
        }
        if (home.contest) return fleet(reserve, home);
    }
    if (home.intel !== 'owned') return;
    if (home.forces.ships && reserve.owner === 'you' && (home.forces.troops >= 2 || reserve.forces.troops >= 2))
        return fleet(home, reserve);
    const support = home.units.find(u => u.unit === 'warship')?.supported;
    if (support?.total === 4 && support.used >= 3) {
        const depot = owned.find(b => b.id !== home.id && !installation(b, 'shipyard_ring').level
            && installation(b, 'shipyard_ring').upgrade?.enabled);
        if (depot) return upgrade(depot, 'shipyard_ring');
        if (support.used === 4 && installation(home, 'shipyard_ring').upgrade?.enabled)
            return upgrade(home, 'shipyard_ring');
    }
}

function campaignOrder(f, relief) {
    const home = f.bodies.find(b => b.is_home);
    const owned = f.bodies.filter(b => b.owner === 'you');
    const hub = f.bodies.find(b => b.kind === 'habitable_planet' && b.id !== home.id && b.orbit.radius === home.orbit.radius);
    if (f.model.tier === 1) return openingWarOrder(f, home, hub, owned);
    if (relief) {
        const orbital = f.research.tracks.find(t => t.kind === 'orbital_warfare');
        if (!orbital.level && orbital.next?.enabled) return {type:'start_research', track:orbital.kind};
        const order = reliefOrder(f, home, owned);
        if (order) return order;
        if (home.intel !== 'owned') return;
    } else {
        if (hub.intel !== 'surveyed' && hub.survey?.enabled) return {type:'survey', target:hub.id};
        if (hub.contest || hub.owner !== 'rival' || f.transits.some(t => t.owner === 'you' && t.kind === 'fleet')) return;
        const strike = hub.assault;
        if (strike?.enabled && strike.forces.ships >= 3 && strike.forces.troops >= 4 && strike.forecast.result === 'occupation')
            return {type:'assault', target:hub.id};
    }
    for (const kind of ['shipyard_ring', 'military_works']) {
        const factory = installation(home, kind);
        if (!factory.level && factory.upgrade?.enabled) return upgrade(home, kind);
    }
    const unit = home.units.find(u => u.enabled && u.supported.used < (relief ? 7 : u.unit === 'warship' ? 4 : 6));
    if (unit) return {type:'build_unit', body:home.id, unit:unit.unit, count:1};
    if (f.income.common < 8 && installation(home, 'mining_site').upgrade?.enabled) return upgrade(home, 'mining_site');
}

function militaryCampaign(relief, seed = 42) {
    call({op:'new_game', seed, mode:'skirmish', rival:relief ? 'aggressor' : 'easy'});
    const orders = [];
    let cursor = 0;
    for (;;) {
        const f = frame(cursor);
        cursor = f.next_event_index;
        const rescued = f.events.find(e => e.kind === 'occupation_broken');
        if (relief && rescued) {
            console.log(`ABI relief broke the occupation at tick ${rescued.tick}.`);
            return;
        }
        if (f.match.outcome) {
            assert.equal(relief, false, 'the relief expedition must break an occupation');
            assert.deepEqual([f.match.outcome.winner, f.match.outcome.path], ['you', 'conquest']);
            const events = frame().events.map(e => e.kind);
            const stages = ['unit_built', 'fleet_launched', 'fleet_arrived', 'orbit_won', 'landing_won',
                'occupation_started', 'world_captured', 'capital_lost', 'rival_collapse_started'];
            for (const stage of stages) assert.ok(events.includes(stage), stage);
            assert.ok(f.tick >= 750);
            console.log(`ABI staged conquest at tick ${f.tick}, throughput ${f.compute.throughput}.`);
            if (process.env.STARFORGE_TRACE_CAMPAIGN) console.log(JSON.stringify(orders));
            return {tick:f.tick, throughput:f.compute.throughput};
        }
        assert.ok(f.tick < 3000, 'military campaign timed out');
        const order = campaignOrder(f, relief);
        if (order) {
            orders.push([f.tick, order]);
            command(order);
        }
        step(6);
    }
}
const {tick:conquestTick,throughput:warThroughput}=militaryCampaign(false);

call({op:'new_game',seed:42,mode:'skirmish',rival:'aggressor'});
step(3600);
assert.deepEqual([frame().match.outcome?.winner,frame().match.outcome?.path],['rival','conquest']);
console.log(`ABI passive human lost to Aggressor at tick ${frame().tick}.`);

modelMatch('skirmish', false);
modelMatch('skirmish', true);
modelMatch('full', true);

militaryCampaign(true, 0);
// A second command center is funded in flight, while the old seat still counts.
call({op:'new_game',seed:42,mode:'skirmish',rival:'aggressor'});
command({type:'survey',target:3});step(18);command({type:'claim',target:3});
let relocationStart;
for(let n=0;n<3600;n++) {
    const f=frame(1e8),home=f.bodies.find(b=>b.is_home),colony=f.bodies.find(b=>b.id===3);
    const t=f.transits.find(t=>t.kind==='fleet' && t.owner==='rival' && t.destination===home.id);
    if(t && t.arrive_tick-f.tick<=9 && colony.relocate?.enabled && relocationStart===undefined){
        command({type:'relocate_capital',body:3}); relocationStart=f.tick;
    }
    if(relocationStart!==undefined && colony.is_capital)break;
    if(f.match.outcome)break;
    step(1);
}
const rescue=frame();
assert.ok(relocationStart!==undefined && rescue.bodies.find(b=>b.id===3).is_capital && !rescue.collapse);
assert.ok(rescue.events.some(e=>e.kind==='collapse_started'));
assert.ok(rescue.events.some(e=>e.kind==='collapse_averted'));
console.log(`ABI relocation ordered at tick ${relocationStart}, averted collapse at ${rescue.tick}.`);

// Leave the first colony undefended. Standard can exploit a visible weakness.
call({op:'new_game', seed:42, mode:'skirmish', rival:'standard'});
command({type:'survey', target:3});
step(18);
command({type:'claim', target:3});
step(3600);
const undefended = frame();
const lostColony = undefended.events.find(e => e.kind === 'world_lost' && e.body === 3);
assert.ok(lostColony, 'Standard should capture the undefended colony');
console.log(`ABI Standard captured the undefended colony at tick ${lostColony.tick}.`);
