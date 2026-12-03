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
assert.equal(frame().transits[0].arrive_tick, 5);
assert.equal(step(5), 5);
assert.equal(frame().bodies[3].traits.energy_potential, 'high');
command({type:'claim', target:4});
assert.equal(step(20), 25);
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
assert.equal(final.tick, 198);
assert.equal(final.model.tier_name, 'Analytical');
assert.deepEqual(final.events.map(e => e.kind), ['training_completed']);
call({op:'load', snapshot});
step(60);
assert.deepEqual(frame(cursor), final);
for (const e of frame().events) console.log(`t=${e.tick}  ${e.text}`);
console.log('ABI, save/load continuation and opening complete at tick 198.');

function checkSoloFrame(f) {
    function checkStrings(value) {
        if (typeof value === 'string') {
            assert.doesNotMatch(value, /(?:^|[^a-z])(?:rivals?|enem(?:y|ies)|sovereigns?|tables?)(?:$|[^a-z])/i);
        } else if (value && typeof value === 'object') {
            Object.values(value).forEach(checkStrings);
        }
    }
    checkStrings(f);
    assert.equal(f.match.players, 1);
    assert.equal(f.match.strikes, false);
    assert.equal(f.rival, null);
    assert.equal(f.collapse, null);
    assert.equal(f.players.length, 1);
    const [player] = f.players;
    assert.equal(player.you, true);
    assert.equal(player.id, f.you);
    assert.equal(player.personality, null);
    assert.equal(player.defeated, false);
    assert.ok(f.transits.every(t => t.owner_id === f.you));
    assert.ok(f.events.every(e => (e.actor_id === null || e.actor_id === f.you)
        && (e.target_id === null || e.target_id === f.you)));
    for (const body of f.bodies) {
        for (const field of ['raid', 'assault', 'strike', 'arsenal', 'interception', 'contest',
            'feeds_rival_compute', 'known_rival_arsenal']) {
            assert.equal(body[field], null, field);
        }
        assert.ok(body.owner_id === null || body.owner_id === f.you);
    }
    if (f.match.outcome) {
        assert.equal(f.model.tier, f.match.winning_tier);
        assert.deepEqual(f.match.outcome, {
            winner: 'you', winner_id: f.you, path: 'model', tick: f.tick,
            worlds: [{id: f.you, worlds: f.bodies.filter(b => b.owner_id === f.you).length}],
        });
    }
}

// Fund common-heavy construction while retaining materials for research and training.
function chooseMining(frame, owned, multiRival) {
    const weights = {common: 2.3, volatiles: 1, rare: 1.5};
    const materials = Object.keys(weights);
    const supply = (m, change) => (frame.stockpiles[m] + 150 * (frame.income[m] + change)) / weights[m];
    let best = Math.min(...materials.map(m => supply(m, 0))) + 90;
    let command;
    for (const body of owned) {
        const active = body.mining?.find(o => o.active)?.income
            ?? (multiRival && body.is_home && owned.length >= 3 && body.output.income);
        if (!active || !body.mining) continue;
        for (const option of body.mining.filter(o => o.enabled)) {
            const next = Math.min(...materials.map(m => supply(m, option.income[m] - active[m])));
            if (next > best) {
                best = next;
                command = {type: 'set_mining', body: body.id, material: option.material};
            }
        }
    }
    return command;
}

// Script a human seat through the public ABI. Choose only orders offered in its frame.
function modelMatch(mode, mind, counterAscension = false, rivals, seed = 42) {
    let crippled=false, launched=false;
    call({op:'new_game', seed, mode, rivals});
    const solo = rivals?.length === 0;
    const multiRival = rivals?.length > 1;
    let checkedRelocation = false;
    let deployed = false, researched = false, ascended = false;
    let eventIndex = 0;
    let result;
    while (true) {
        const f = frame(eventIndex);
        if (solo) {
            checkSoloFrame(f);
            const destination = !checkedRelocation && f.bodies.find(b => b.relocate?.enabled);
            if (destination) {
                const {snapshot} = call({op:'save'});
                command({type:'relocate_capital', body:destination.id});
                step(destination.relocate.ticks);
                const moved = frame(f.next_event_index);
                checkSoloFrame(moved);
                assert.equal(moved.players[0].home, destination.id);
                assert.ok(moved.events.some(e => e.kind === 'capital_relocated'));
                call({op:'load', snapshot});
                assert.deepEqual(frame(eventIndex), f);
                checkedRelocation = true;
            }
        }
        eventIndex = f.next_event_index;
        assert.equal(f.opening, null);
        assert.equal(f.match.mode, mode);
        crippled ||= f.events.some(e => e.kind === "world_crippled");
        researched ||= f.events.some(e => e.kind === 'research_completed');
        ascended ||= f.events.some(e => e.kind === 'ascension_started');
        assert.equal(f.compute.throughput, f.compute.upkeep + f.compute.training + f.compute.agents + f.compute.research + f.compute.free);
        if (f.match.outcome) {
            result = f.match.outcome;
            break;
        }
        assert.ok(f.tick < (counterAscension ? 7000 : 3600), 'campaign timed out');
        if(mode==='skirmish' && !mind && f.tick===conquestTick){
            console.log(`Model campaign throughput at tick ${f.tick}: ${f.compute.throughput}; conquest campaign: ${warThroughput}.`);
            assert.ok(f.compute.throughput>warThroughput);
        }
        const owned = f.bodies.filter(b => b.owner === 'you');
        const infrastructure = owned.flatMap(b => b.infrastructure.map(i => ({b, i})));
        const repair = infrastructure.find(({i}) => i.repair?.enabled && (i.condition === 'offline' || f.training?.stalled && ['energy_producer','datacenter','relay_uplink'].includes(i.kind)));
        const limiter = f.compute.energy < f.compute.capacity ? 'energy_producer' : 'datacenter';
        const upgrade = infrastructure.filter(({i}) => i.kind === limiter && i.upgrade?.enabled)
            .sort((a,b)=> multiRival
                ? (b.i.effect.next-b.i.effect.current)/b.i.upgrade.cost.common - (a.i.effect.next-a.i.effect.current)/a.i.upgrade.cost.common
                : a.i.level - b.i.level || b.i.effect.next - a.i.effect.next)[0];
        const scarce = b => ['gas_giant','asteroid_cluster'].includes(b.kind) && !owned.some(o => o.kind === b.kind);
        const choose = kind => f.bodies.filter(b => b[kind]?.enabled && (kind!=='survey' || b.intel!=='surveyed')).sort((a, b) =>
            Number(scarce(b)) - Number(scarce(a)) || a[kind].ticks - b[kind].ticks)[0];
        const claim = choose('claim'), pacify = choose('pacify'), survey = choose('survey');
        const weapon = counterAscension && escalationOrder(f, owned, launched);
        const home=owned.find(b=>b.is_capital);
        const fort=multiRival && home?.infrastructure.find(i=>i.kind==='ground_defense_site' && i.level<3 && i.upgrade?.enabled);
        const homeMine=home?.infrastructure.find(i=>i.kind==="mining_site");
        const goal = Math.max(900, f.training_option?.cost.common ?? 0);
        const surplus = f.exchange?.filter(o => o.enabled && o.get === 'common')
            .sort((a,b)=>f.stockpiles[b.give]-f.stockpiles[a.give])[0];
        const buy = surplus && Math.min(goal - f.stockpiles.common, surplus.max,
            Math.floor((f.stockpiles[surplus.give] - 1600)/5));
        const mining = chooseMining(f, owned, multiRival);
        if (multiRival && f.training_option?.enabled) command({type:'start_training'});
        else if (mining) command(mining);
        else if (multiRival && buy > 80) command({type:'exchange',give:surplus.give,get:'common',amount:buy});
        else if (multiRival && homeMine?.level<4 && homeMine.upgrade?.enabled && (owned.length>=3 || f.training)) command({type:'upgrade',body:home.id,infra:'mining_site'});
        else if (fort && f.model.tier>=2 && f.transits.some(t=>t.kind==="fleet" && t.destination===home.id)) command({type:'upgrade',body:home.id,infra:fort.kind});
        else if (weapon) {
            if (weapon.type === 'launch_strike') {
                exerciseSalvos(f, weapon);
                launched=true;
            }
            command(weapon);
        }
        else if (repair) command({type:'repair', body:repair.b.id, infra:repair.i.kind});
        else if (mind && !deployed && f.agents.find(a => a.kind === 'economic_optimizer')?.deploy.enabled) {
            command({type:'deploy_agent',agent:'economic_optimizer'}); deployed = true;
        }
        else if (mind && !researched && f.research?.tracks.find(t => t.kind === 'datacenter_systems')?.next?.enabled)
            command({type:'start_research',track:'datacenter_systems'});
        else if (f.training_option?.enabled && (!counterAscension || f.model.tier < 4 || crippled)) command({type:'start_training'});
        else if (f.model.tier >= 2 && owned.find(b => b.is_home)?.infrastructure.some(i => i.kind === 'datacenter' && (!multiRival || i.level<4) && i.upgrade?.enabled))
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
        else if (multiRival && homeMine?.upgrade?.enabled && homeMine.level<4 && f.model.tier>=2 && owned.length>=4 && f.training_option && f.training_option.blockers.some(b=>b.startsWith('Not enough'))) {
            const mine=infrastructure.find(({i,b})=>i.kind==='mining_site' && i.upgrade?.enabled && b.is_home && i.level<4);
            if (mine) command({type:'upgrade',body:mine.b.id,infra:mine.i.kind});
        }
        else if (claim) command({type:'claim',target:claim.id});
        else if (pacify) command({type:'pacify',target:pacify.id});
        else if (survey) command({type:'survey',target:survey.id});
        else {
            const mine = infrastructure.find(({i}) => i.kind === 'mining_site' && i.upgrade?.enabled);
            if (mine) command({type:'upgrade',body:mine.b.id,infra:mine.i.kind});
        }
        // Only the economic comparison samples the exact end of the military campaign.
        const interval = mode === 'full' ? 8 : mind ? 5 : 6;
        const sampleConquest = mode === 'skirmish' && !mind && f.tick < conquestTick;
        step(sampleConquest ? Math.min(interval, conquestTick - f.tick) : interval);
    }
    if (counterAscension) {
        assert.ok(launched && crippled && frame().events.some(e=>e.kind==='rival_ascension_interrupted'), 'cripple the announced ascension site');
        const impact = frame().events.find(e=>e.kind==='world_crippled');
        assert.equal(impact.tick, 3272);
        console.log(`ABI crippled the rival ascension site at tick ${impact.tick}.`);
    }
    if (multiRival) {
        const history = JSON.parse(call({op: 'save'}).snapshot).event_log;
        const battle = history.find(e => ['OrbitWon', 'OrbitLost'].includes(e.kind.War?.action)
            && e.player_id > 1 && e.kind.War.other > 1 && e.player_id !== e.kind.War.other);
        assert.ok(battle, 'two other seats fought for orbit');
        console.log(`P${battle.player_id} fought P${battle.kind.War.other} in orbit at tick ${battle.tick_id}.`);
    }
    assert.equal(result.winner, 'you');
    assert.equal(result.path, 'model');
    if (multiRival) assert.equal(result.tick, 1464);
    else if (counterAscension) assert.equal(result.tick, 3637);
    else if (solo) {
        assert.ok(checkedRelocation);
        assert.equal(result.tick, 1845);
    }
    else if (mode === 'full') assert.equal(result.tick, 2141);
    else assert.equal(result.tick, mind ? 1355 : 1507);
    assert.equal(step(100), result.tick);
    if (mind) assert.ok(deployed && researched, 'the human must deploy and complete research');
    if (mode === 'full') assert.ok(ascended && frame().model.tier === 5);
    console.log(`ABI ${solo ? 'solo ' : ''}${mode} (agents and research: ${mind}): model win at tick ${result.tick}.`);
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
    const moon = raidFrame.bodies.find(b => b.id === rivalMoon);
    if (raidFrame.tick % 40 === 0 && moon.survey?.enabled && !moon.raid?.enabled)
        command({type:'survey', target:rivalMoon});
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
assert.deepEqual([cutTick, disrupted, uninterrupted], [280, 474, 420]);
console.log(`ABI raid cut ${raidTarget.name} at tick ${cutTick}. Easy reached Analytical at ${disrupted}, compared with ${uninterrupted} without the raid.`);

// Both campaigns pay for their forces from a fresh human seat. The invasion
// timeline can also be replayed with crates/starforge-cli/conquest.sh.
function installation(body, kind) {
    return body.infrastructure?.find(i => i.kind === kind);
}
function upgrade(body, infra) {
    return {type:'upgrade', body:body.id, infra};
}

function escalationOrder(f, owned, launched) {
    if (launched || f.model.tier < 3) return;
    const track=f.research.tracks.find(t=>t.kind==='strategic_ordnance');
    if (!track.level && track.next?.enabled) return {type:'start_research',track:track.kind};
    if (track.level===1 && track.next?.enabled) return {type:'start_research',track:track.kind};
    const site=f.bodies.find(b=>b.id===f.rival.training?.site);
    const capital=f.bodies.find(b=>b.is_capital && b.owner==='rival') ??
        f.bodies.find(b=>b.kind==='habitable_planet' && b.id!==1 && b.orbit.radius===owned.find(b=>b.is_home).orbit.radius);
    const scout=site??capital;
    if(scout && scout.intel!=='surveyed' && scout.survey?.enabled)return {type:'survey',target:scout.id};
    const base=owned.find(b=>b.arsenal);
    if(!base) {
        const b=owned.find(b=>installation(b,'strategic_arsenal')?.upgrade?.enabled);
        if(b)return upgrade(b,'strategic_arsenal');
        return;
    }
    if(base.arsenal.capacity<8 && installation(base,'strategic_arsenal')?.upgrade?.enabled)return upgrade(base,'strategic_arsenal');
    const option=site?.strike?.cripple;
    if(option?.enabled && base.arsenal.warheads>=Math.min(8,option.warheads_needed+3))
        return {type:'launch_strike',origin:base.id,target:site.id,warheads:base.arsenal.warheads,yield:'cripple'};
    if(base.arsenal.build.enabled)return {type:'build_warhead',body:base.id};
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
            if (plan.enabled && plan.forecast?.result === 'relieved') return order;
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
            assert.equal(rescued.tick, 779);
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
            assert.equal(f.tick, 1022);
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
assert.equal(frame().tick, 892);
console.log(`ABI passive human lost to Aggressor at tick ${frame().tick}.`);

modelMatch('skirmish', false);
modelMatch('skirmish', true);
modelMatch('full', true);
modelMatch('full', true, false, []);

militaryCampaign(true, 0);
// A second command center is funded in flight, while the old seat still counts.
call({op:'new_game',seed:42,mode:'skirmish',rival:'aggressor'});
command({type:'survey',target:3});step(18);command({type:'claim',target:3});
let relocationStart;
for(let n=0;n<3600;n++) {
    const f=frame(1e8),home=f.bodies.find(b=>b.is_home),colony=f.bodies.find(b=>b.id===3);
    if (f.tick%6===0 && !home.contest && !relocationStart) {
        const district=f.bodies.filter(b=>!b.is_home && ['asteroid_cluster','barren_world','gas_giant'].includes(b.kind));
        const claim=district.find(b=>b.claim?.enabled);
        const survey=district.find(b=>b.intel==='obscured' && b.survey?.enabled);
        if(claim) command({type:'claim',target:claim.id});
        else if(survey) command({type:'survey',target:survey.id});
    }
    if(home.contest?.stage==='hold' && home.contest.remaining_ticks<=62 && colony.relocate?.enabled && relocationStart===undefined){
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
assert.deepEqual([relocationStart, rescue.tick], [830, 918]);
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
assert.equal(lostColony.tick, 781);
console.log(`ABI Standard captured the undefended colony at tick ${lostColony.tick}.`);

modelMatch("full", true, true);


function exerciseSalvos(f, order) {
    const checkpoint=call({op:'save'}).snapshot;
    const saved=JSON.parse(checkpoint);
    const target=f.bodies.find(b=>b.id===order.target);
    const local=saved.state.locations.find(l=>l.location_id===target.id);
    const defence=local.infrastructure.filter(i=>['DefenseLattice','GroundDefenseSite'].includes(i.kind) && i.condition!=='Offline')
        .reduce((sum,i)=>sum+(i.kind==='GroundDefenseSite'?Math.ceil(i.tier/2):i.tier),Math.floor(local.military.forces.ships/2));
    assert.ok(defence+1<=order.warheads);
    command({...order, warheads:defence+1});
    const transit=frame().transits.find(t=>t.kind==='strike');
    step(transit.arrive_tick-f.tick);
    const events=frame(f.next_event_index).events;
    assert.ok(events.some(e=>e.kind==='strike_intercepted'), 'defender must intercept a previously penetrating salvo');
    assert.equal(transit.arrive_tick, 3272);
    console.log(`ABI announced salvo against ${target.name}: ${defence} intercepts at launch, all ${defence+1} stopped at tick ${transit.arrive_tick}.`);
    call({op:'load',snapshot:checkpoint});
    const soft=f.bodies.filter(b=>b.owner==='rival' && b.strike?.destroy.enabled)
        .sort((a,b)=>a.strike.destroy.warheads_needed-b.strike.destroy.warheads_needed)[0];
    assert.ok(soft, 'survey a rival colony for a destruction strike');
    command({...order,target:soft.id,yield:'destroy'});
    const flight=frame().transits.find(t=>t.kind==='strike');
    step(flight.arrive_tick-f.tick);
    const dead=frame().bodies.find(b=>b.id===soft.id);
    assert.ok(dead.destroyed && !dead.claim && !dead.infrastructure);
    assert.equal(flight.arrive_tick, 3272);
    console.log(`ABI destroyed ${soft.name} at tick ${flight.arrive_tick}.`);
    call({op:'load',snapshot:checkpoint});
}

// Late tactical fixtures use the normal snapshot loader and unmodified full-match rules.
// All spending, fleet movement, work, wear and incident resolution below use ABI commands.
function tacticalSave() {
    call({op:'new_game',mode:'full',seed:42});
    return JSON.parse(call({op:'save'}).snapshot);
}
function settled(save,index) {
    const b=save.state.locations[index];
    b.territory='Owned';
    b.controller=1;
    b.relay_status='Connected';
    b.infrastructure=[facility('RelayUplink')];
    save.state.players[0].visibility.surveyed_location_ids.push(b.location_id);
    return b;
}
function facility(kind,tier=1) {return {kind,tier,wear:0,condition:'Operational'};}
// Siege one capital with no landing party. Two surviving colonies jointly fund relocation.
function relocateFromPool() {
    const s = tacticalSave();
    const home = s.state.locations[0];
    const refuge = settled(s, 2);
    const supplier = settled(s, 3);
    const stock = (common_materials, volatiles, rare_materials) => ({common_materials, volatiles, rare_materials});
    home.stockpiles = stock(17, 8, 2);
    home.military.siege = {attacker:2, forces:{ships:1,troops:0}, capture_at:null};
    refuge.stockpiles = stock(340, 140, 200);
    supplier.stockpiles = stock(340, 140, 200);
    refuge.infrastructure.push(facility('Datacenter'), facility('EnergyProducer'));
    call({op:'load', snapshot:JSON.stringify(s)});
    const f = frame();
    const offer = f.bodies.find(b => b.id === refuge.location_id).relocate;
    assert.ok(offer.enabled && f.compute.throughput > 0 && f.bodies[0].disconnected);
    assert.deepEqual(f.stockpiles, offer.cost);
    const local = f.bodies[0].local_stock;
    command({type:'relocate_capital', body:refuge.location_id});
    const paid = frame();
    assert.deepEqual(paid.stockpiles, {common:0,volatiles:0,rare:0});
    assert.deepEqual(paid.bodies[0].local_stock, local);
    assert.deepEqual(paid.relocation, {destination:refuge.location_id, remaining_ticks:offer.ticks, required_ticks:offer.ticks});
    step(offer.ticks);
    assert.equal(frame().bodies.find(b=>b.id===refuge.location_id).is_capital,true);
    assert.equal(frame().relocation,null);
    console.log(`ABI blockaded capital kept local ${JSON.stringify(local)}; connected throughput ${f.compute.throughput}, paid ${JSON.stringify(offer.cost)}, relocated at ${frame().tick}.`);
}
relocateFromPool();
function localProduction() {
    const s=tacticalSave(),home=s.state.locations[0],refuge=settled(s,2);
    home.stockpiles={common_materials:0,volatiles:0,rare_materials:0};
    home.infrastructure.push(facility('MilitaryWorks'));
    home.military.siege={attacker:2,forces:{ships:1,troops:0},capture_at:null};
    refuge.military.forces={ships:2,troops:0};
    s.state.players[0].model_tier=2;
    call({op:'load',snapshot:JSON.stringify(s)});
    step(35);
    const f=frame(),b=f.bodies[0];
    assert.ok(b.disconnected && b.local_stock.common>=85);
    const u=b.units.find(u=>u.unit==='ground_force');
    command({type:'build_unit',unit:u.unit,body:b.id,count:1});
    assert.equal(frame().bodies[0].local_stock.common,b.local_stock.common-u.cost.common);
    assert.deepEqual(frame().stockpiles,f.stockpiles);
    step(u.ticks);
    assert.equal(frame().bodies[0].forces.troops,1);
    command({type:'send_fleet',origin:refuge.location_id,target:b.id,ships:2,troops:0});
    const flight=frame().transits.find(t=>t.kind==='fleet');
    step(flight.arrive_tick-frame().tick-1);
    const cut=frame();
    step(1);
    const joined=frame();
    assert.equal(joined.bodies[0].local_stock,null);
    const delivered=joined.events.filter(e=>e.kind==='local_stock_delivered' && e.body===b.id);
    assert.equal(delivered.length,1);
    assert.equal(joined.stockpiles.common,cut.stockpiles.common+cut.income.common+cut.bodies[0].local_stock.common+cut.bodies[0].output.income.common);
    assert.equal(35 + u.ticks, 54);
    const mining = joined.bodies[0].mining.find(o => o.material === 'rare');
    command({type:'set_mining',body:b.id,material:'rare'});
    assert.deepEqual(frame().bodies[0].output.income,mining.income);
    const offer=installation(joined.bodies[0],'military_works').recycle;
    command({type:'recycle',body:b.id,infra:'military_works'});
    step(offer.ticks);
    const recycled=frame(joined.next_event_index);
    assert.equal(installation(recycled.bodies[0],'military_works').level,0);
    assert.deepEqual(recycled.events.find(e=>e.kind==='infra_recycled').data.refund,offer.refund);
    console.log(`ABI isolated garrison built at tick ${35+u.ticks}. ${delivered[0].text}`);
}


localProduction();

// A passive defender develops only the home garrison. Stop on the first public defeat or victory.
function watchRivals(mode, rivals, expectedTick, seed = 42) {
    call({op: 'new_game', mode, rivals, seed});
    let cursor = 0;
    for (;;) {
        const f = frame(cursor);
        cursor = f.next_event_index;
        assert.ok(!f.players.find(p => p.you).defeated, 'the human defender survived');
        const defeated = f.events.find(e => e.kind === 'player_defeated' && e.actor_id !== f.you);
        if (defeated) {
            const capture = frame().events.find(e => e.kind === 'foreign_capital_fell' && e.target_id === defeated.actor_id);
            assert.ok(capture && capture.actor_id !== f.you);
            assert.equal(defeated.target_id, capture.actor_id);
            assert.equal(defeated.tick, expectedTick);
            console.log(`ABI ${f.players.length}-seat ${mode}: P${capture.actor_id} took P${defeated.actor_id}'s capital. Human witnessed the defeat at tick ${defeated.tick}.`);
            return;
        }
        if (f.match.outcome) {
            assert.equal(rivals.length, 2, 'the four-seat observer must witness a foreign defeat');
            assert.equal(f.match.outcome.winner, 'rival');
            assert.equal(f.match.outcome.tick, expectedTick);
            console.log(`ABI ${f.players.length}-seat ${mode}: human survived to victory by P${f.match.outcome.winner_id} at tick ${f.match.outcome.tick}.`);
            return;
        }
        assert.ok(f.tick < (mode === 'full' ? 4800 : 3600));
        const home = f.bodies.find(b => b.is_capital && b.owner === 'you');
        const fort = home?.infrastructure.find(i => ['defense_lattice', 'ground_defense_site'].includes(i.kind)
            && i.level < 3 && i.upgrade?.enabled);
        if (fort) command(upgrade(home, fort.kind));
        step(12);
    }
}
watchRivals('skirmish', ['easy', 'standard'], 1160);
watchRivals('full', ['easy', 'aggressor', 'easy'], 1142, 1);
modelMatch('skirmish', true, false, ['aggressor', 'aggressor', 'aggressor'], 0);
