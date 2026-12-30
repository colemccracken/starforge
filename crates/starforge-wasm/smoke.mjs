// Exercise the same buffers and JSON messages as the browser, with no imports.
import { readFileSync } from 'node:fs';
import {client} from './client.mjs';
import assert from 'node:assert/strict';

const module = new WebAssembly.Module(readFileSync(process.argv[2] ?? process.env.STARFORGE_WASM));
assert.deepEqual(WebAssembly.Module.imports(module), []);
assert.deepEqual(WebAssembly.Module.exports(module).map(e => [e.name, e.kind]).sort(), [
    ['memory', 'memory'], ['sf_alloc', 'function'], ['sf_call', 'function'],
    ['sf_free', 'function'], ['sf_last_len', 'function'],
]);
const {call,callRaw,command,frame,step,match,request} = client(module);

assert.equal(callRaw(new Uint8Array([255])).ok, false);
const guide = call({op:'rules',mode:'full'}).rules;
const unit = guide.unlocks.find(n => n.id === 'warship');
const fleet = {ships:1,troops:1,military:0,stance:'steady'};
const fight = call({op:'forecast_battle',mode:'full',attacker:fleet,
    world:{...fleet,lattice:0,ground_site:0,cut_off:false}}).forecast;
assert.equal(fight.result,'repelled_in_orbit');
const swarm = call({op:'forecast_battle',mode:'full',
    attacker:{...fleet,military:4},
    world:{...fleet,ships:0,troops:0,lattice:0,ground_site:0,cut_off:false}}).forecast;
assert.equal(swarm.hold_ticks,40);
for (const homeworld of [true, false]) {
    const win = call({op:'forecast_battle',mode:'full',attacker:fleet,
        world:{...fleet,homeworld,ships:0,troops:0,lattice:0,ground_site:0,cut_off:false}}).forecast;
    assert.deepEqual([win.result,win.hold_ticks],homeworld ? ['occupation',80] : ['capture',null]);
}
assert.equal(fight.stages[0].attacker.strength,unit.strength);
assert.equal(call({op:'forecast_strike',mode:'full',warheads:3,yield:'destroy',
    world:{lattice:2,ground_site:0,ships:0,blockaded:false}}).forecast.result,'crippled');
assert.equal(call({op:'new_game', seed:42}).parity, undefined);
assert.equal(frame().compute.free, 30);
command({type:'survey', target:4});
assert.equal(frame().transits[0].arrive_tick, 4);
assert.equal(step(4), 4);
assert.equal(frame().bodies[3].traits.energy_potential, 'high');
command({type:'claim', target:4});
assert.equal(step(15), 19);
assert.equal(frame().bodies[3].connected, true);
step(19);
command({type:'upgrade',body:4,infra:'datacenter'});
step(20);
command({type:'upgrade',body:4,infra:'energy_producer'});
step(14);
assert.equal(frame().compute.limiter, 'energy');
assert.equal(frame().compute.throughput, 40);
step(6);
assert.deepEqual(frame().compute, {energy:100,capacity:70,limiter:'capacity',throughput:70,upkeep:10,training:0,agents:0,research:0,free:60});
command({type:'start_training'});
assert.equal(frame().compute.training, 60);
step(30);
const {snapshot} = call({op:'save'});
const cursor = frame().next_event_index;
step(30);
const final = frame(cursor);
assert.equal(final.opening.finished, true);
assert.equal(final.tick, 138);
assert.equal(final.model.tier_name, 'Analytical');
assert.deepEqual(final.events.map(e => e.kind), ['training_completed']);
call({op:'load', snapshot});
step(30);
assert.deepEqual(frame(cursor), final);
for (const e of frame().events) console.log(`t=${e.tick}  ${e.text}`);
console.log(`ABI, save/load continuation and opening complete at tick ${final.tick}.`);

// Keep an offline match alive while driving both sides of a separate hosted game.
{
    const solo = call({ op: 'save' }).snapshot;
    // The same geography and assessment survive a reload and a change of opponents.
    const {parity} = call({op:'new_game', mode:'full', seed:42, rivals:['standard','easy']});
    assert.ok(parity.passed && parity.matched_starts);
    assert.ok(Number.isInteger(parity.spacing) && parity.spacing >= 0 && parity.spacing <= 100);
    assert.equal(parity.orbit_speed_percent, 100);
    assert.deepEqual(parity.star, {kind:'yellow_white', habitable_inner:608, habitable_outer:912});
    assert.ok(['habitable', 'ice', 'volcanic', 'asteroid_belt'].includes(parity.planet_focus));
    assert.ok([1, 2].includes(parity.home_moons));
    assert.ok(parity.checks.some(c => c.metric === 'rich_barren'));
    for (const check of parity.checks) {
        assert.equal(check.seat_ticks.length, 3);
        assert.ok(check.max_gap <= check.gap_limit);
        if (check.time_limit !== null) assert.ok(Math.max(...check.seat_ticks) <= check.time_limit);
    }
    assert.equal(frame().parity, undefined);
    assert.deepEqual(call({op:'load', snapshot:call({op:'save'}).snapshot}).parity, parity);
    call({ op: 'load', snapshot: solo });
    call({ op: 'table_create', mode: 'full', seed: 42, seats: ['human', 'human', 'aggressor'] });
    assert.deepEqual(match('table_info').parity, parity);
    const host = match('table_join', { name: 'Ada' });
    const guest = match('table_join', { name: 'Grace' });
    assert.deepEqual([host.seat, guest.seat], [1, 2]);
    const control = (token, action) => match('table_control', { token, action });
    const poll = (token) => match('table_call', { token, request: { op: 'frame', events_from: 0 } }).frame;
    control(host.token, 'start');
    assert.equal(match('table_info').parity, undefined);
    assert.equal(match('table_info').star_kind, parity.star.kind);
    const {star, home_moons, spacing, planet_focus, orbit_speed_percent} = parity;
    assert.deepEqual(match('table_info').system_settings, {star, home_moons, spacing, planet_focus, orbit_speed_percent});
    assert.deepEqual(request({ op: 'table_control', body: { token: guest.token, action: 'pause' } }), {
        status: 403, body: { ok: false, code: 'not_host', message: 'Only the host seat can control the clock.' },
    });
    for (const { seat, token } of [host, guest]) {
        const f = poll(token);
        assert.equal(f.you, seat);
        const home = f.bodies.find(b => b.is_home);
        const moon = f.bodies.find(b => b.orbit.parent === home.id);
        assert.deepEqual(match('table_call', { token, request: { op: 'command', command: { type: 'survey', target: moon.id } } }), { ok: true });
    }
    for (const [own, other] of [[host, guest], [guest, host]]) {
        const f = poll(own.token);
        const theirHome = poll(other.token).bodies.find(b => b.is_home).id;
        assert.equal(f.bodies.find(b => b.id === theirHome).infrastructure, null);
        assert.deepEqual(f.transits.map(t => t.owner_id), [own.seat]);
    }
    assert.deepEqual(match('table_call', { token: guest.token, request: { op: 'frame', events_from: 2 ** 40 } }).frame.events, []);
    call({ op: 'table_dev_set_connected', seat: guest.seat, connected: false });
    poll(guest.token);
    assert.equal(match('table_info').seats[1].connected, false);
    call({ op: 'table_dev_set_connected', seat: guest.seat, connected: null });
    assert.equal(match('table_info').seats[1].connected, true);
    call({ op: 'table_advance', ms: 750 });
    const saved = call({ op: 'table_save' }).snapshot;
    const continueGame = () => {
        assert.equal(call({ op: 'table_advance', ms: 250 }).tick, 1);
        assert.equal(call({ op: 'table_advance', ms: 30000 }).tick, 4);
        return [poll(host.token), poll(guest.token)];
    };
    const continued = continueGame();
    call({ op: 'table_create', mode: 'skirmish', seed: 7, seats: ['human', 'human'] });
    call({ op: 'table_load', snapshot: saved });
    assert.equal(request({ op: 'table_load', snapshot: solo }).code, 'invalid_snapshot');
    call({ op: 'new_game', seed: 7 });
    call({ op: 'load', snapshot: solo });
    assert.deepEqual(continueGame(), continued);
    assert.equal(call({ op: 'save' }).snapshot, solo);
    console.log('Hosted ABI: two private seats, host refusal, clock debt and snapshot continuation.');
}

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
function chooseMining(frame, owned) {
    if (owned.some(b => b.retooling_ticks != null)) return;
    const weights = {common: 2.3, volatiles: 1, rare: 1.5};
    const materials = Object.keys(weights);
    const supply = (m, change) => (frame.stockpiles[m] + 150 * (frame.income[m] + change)) / weights[m];
    let best = Math.min(...materials.map(m => supply(m, 0))) + 250;
    let command;
    for (const body of owned) {
        const active = body.mining?.find(o => o.active)?.income;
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

// These scripted campaigns budget for one purchase at a time in each track.
// A second project can now be offered while the first is still in progress.
function readyIdleTrack(f, kind) {
    if (f.research?.projects.some(p => p.track === kind)) return;
    return f.research?.tracks.find(t => t.kind === kind && t.next?.enabled);
}

// Script a human seat through the public ABI. Choose only orders offered in its frame.
function modelMatch(mode, mind, counterAscension = false, rivals, seed = 42) {
    let crippled=false, launched=false;
    call({op:'new_game', seed, mode, rivals});
    const solo = rivals?.length === 0;
    const multiRival = rivals?.length > 1;
    let deployed = false, researched = false, ascended = false;
    let parallelResearch = false;
    let eventIndex = 0;
    let result;
    while (true) {
        const f = frame(eventIndex);
        if (solo) {
            checkSoloFrame(f);
        }
        if (solo && f.research.projects.length === 2) {
            const [first, second] = f.research.projects;
            assert.deepEqual(f.research.active, first);
            assert.deepEqual([first.track, second.track], ['inference', 'defense']);
            parallelResearch ||= f.research.projects.every(p => p.progress_ticks > 0 && !p.paused);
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
        if(mode==='skirmish' && !mind && f.tick===comparisonTick){
            console.log(`Model campaign throughput at tick ${f.tick}: ${f.compute.throughput}; conquest campaign: ${warThroughput}.`);
            assert.ok(f.compute.throughput>warThroughput);
        }
        const owned = f.bodies.filter(b => b.owner === 'you');
        const infrastructure = owned.flatMap(b => b.infrastructure.map(i => ({b, i})));
        const repair = infrastructure.find(({i}) => i.repair?.enabled && (i.condition === 'offline' || f.training?.stalled && ['energy_producer','datacenter'].includes(i.kind)));
        const limiter = f.compute.energy < f.compute.capacity ? 'energy_producer' : 'datacenter';
        const upgrade = infrastructure.filter(({i}) => i.kind === limiter && i.upgrade?.enabled)
            .sort((a,b)=> multiRival
                ? (b.i.effect.next-b.i.effect.current)/b.i.upgrade.cost.common - (a.i.effect.next-a.i.effect.current)/a.i.upgrade.cost.common
                : a.i.level - b.i.level || b.i.effect.next - a.i.effect.next)[0];
        // Once strategic weapons compete with construction, add power or capacity in unused berths.
        const orbital = limiter === 'energy_producer' ? 'solar_array' : 'compute_platform';
        const boost = counterAscension && f.model.tier >= 3 && infrastructure.find(({i}) =>
            i.kind === orbital && !i.level && i.upgrade?.enabled);
        const scarce = b => ['gas_giant','asteroid_cluster'].includes(b.kind) && !owned.some(o => o.kind === b.kind);
        const choose = kind => f.bodies.filter(b => b[kind]?.enabled && (kind!=='survey' || b.intel!=='surveyed')).sort((a, b) =>
            Number(scarce(b)) - Number(scarce(a)) || a[kind].ticks - b[kind].ticks)[0];
        const claim = choose('claim'), pacify = choose('pacify'), survey = choose('survey');
        const weapon = counterAscension && escalationOrder(f, owned, launched);
        const home=owned.find(b=>b.is_home);
        const fort=multiRival && home?.infrastructure.find(i=>i.kind==='military_works' && i.level<3 && i.upgrade?.enabled);
        const homeMine=home?.infrastructure.find(i=>i.kind==="mining_site");
        const goal = Math.max(900, f.training_option?.cost.common ?? 0);
        const surplus = f.exchange?.filter(o => o.enabled && o.get === 'common')
            .sort((a,b)=>f.stockpiles[b.give]-f.stockpiles[a.give])[0];
        const buy = surplus && Math.min(goal - f.stockpiles.common, surplus.max,
            Math.floor((f.stockpiles[surplus.give] - 1600)/5));
        const mining = chooseMining(f, owned);
        const expanding = multiRival && owned.length < 6;
        // Against three aggressors, protect exposed colonies before adding another.
        const threatened = multiRival && owned.find(b =>
            f.transits.some(t => t.owner === 'rival' && t.kind === 'fleet' && t.destination === b.id)
            && b.infrastructure.some(i => i.kind === 'defense_lattice' && i.level < 2 && i.upgrade?.enabled));
        if (threatened) command({type:'upgrade', body:threatened.id, infra:'defense_lattice'});
        else if (expanding && claim) command({type:'claim',target:claim.id});
        else if (expanding && survey && !f.transits.some(t=>t.owner==='you' && t.kind==='survey')) command({type:'survey',target:survey.id});
        else if (expanding && pacify) command({type:'pacify',target:pacify.id});
        else if (mode === 'skirmish' && f.training_option?.enabled) command({type:'start_training'});
        else if (mining) command(mining);
        // Trade surplus for common to fund Military IV before the rival finishes ascension.
        else if ((mode === 'skirmish' || counterAscension && f.model.tier === 4) && buy > 80)
            command({type:'exchange',give:surplus.give,get:'common',amount:buy});
        else if (multiRival && homeMine?.level<4 && homeMine.upgrade?.enabled && (owned.length>=3 || f.training)) command({type:'upgrade',body:home.id,infra:'mining_site'});
        else if (fort && f.model.tier>=1 && f.transits.some(t=>t.kind==="fleet" && t.destination===home.id)) command({type:'upgrade',body:home.id,infra:fort.kind});
        else if (weapon) {
            if (weapon.type === 'launch_strike') {
                exerciseSalvos(f, weapon);
                launched=true;
            }
            command(weapon);
        }
        else if (counterAscension && launched && readyIdleTrack(f, 'inference')?.level === 0)
            command({type:'start_research',track:'inference'});
        else if (counterAscension && launched && readyIdleTrack(f, 'training')?.level === 0)
            command({type:'start_research',track:'training'});
        else if (repair) command({type:'repair', body:repair.b.id, infra:repair.i.kind});
        else if (mind && !deployed && f.agents.find(a => a.kind === 'economic_optimizer')?.deploy.enabled) {
            command({type:'deploy_agent',agent:'economic_optimizer'}); deployed = true;
        }
        // In solo, bank enough common to start Defense alongside Inference.
        else if (mind && !researched && (!solo || f.stockpiles.common > 300) && readyIdleTrack(f, 'inference'))
            command({type:'start_research',track:'inference'});
        else if (solo && f.research.projects.some(p => p.track === 'inference')
            && readyIdleTrack(f, 'defense'))
            command({type:'start_research',track:'defense'});
        else if (f.training_option?.enabled && (!counterAscension || f.model.tier < 4 || crippled)) command({type:'start_training'});
        else if (f.model.tier >= 2 && owned.find(b => b.is_home)?.infrastructure.some(i => i.kind === 'datacenter' && (i.level < 4 || mind && !multiRival) && i.upgrade?.enabled))
            command({type:'upgrade',body:owned.find(b => b.is_home).id, infra:'datacenter'});
        else if (f.model.tier === 4 && !f.training && !f.training_option.site && infrastructure.some(({i}) => i.kind === 'ascension_complex' && i.upgrade?.enabled))
            command({type:'upgrade', body:infrastructure.find(({i}) => i.kind === 'ascension_complex' && i.upgrade?.enabled).b.id, infra:'ascension_complex'});
        else if (f.training_option?.blockers.every(b => b.startsWith('Not enough '))) {
            // Bank the quoted setup cost once the compute and development gates are met.
        }
        else if (boost && f.training_option && f.compute.free < f.training_option.required_throughput)
            command({type:'upgrade', body:boost.b.id, infra:orbital});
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
        const interval = mode === 'full' ? 8 : mind ? 5 : 6;
        step(interval);
    }
    if (counterAscension) {
        const built = frame().bodies.filter(b => b.owner === 'you').flatMap(b => b.infrastructure);
        for (const kind of ['solar_array', 'compute_platform']) {
            assert.ok(built.some(i => i.kind === kind && i.level === 2), `deploy a level 2 ${kind}`);
        }
        assert.ok(launched && crippled && frame().events.some(e=>e.kind==='rival_ascension_interrupted'), 'cripple the announced ascension site');
        const impact = frame().events.find(e=>e.kind==='world_crippled');
        assert.equal(impact.tick, 2648);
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
    if (solo) assert.ok(parallelResearch, 'both research tracks must progress together');
    if (multiRival) assert.equal(result.tick, 1011);
    else if (counterAscension) assert.equal(result.tick, 3174);
    else if (solo) assert.equal(result.tick, 2014);
    else if (mode === 'full') assert.equal(result.tick, 3404);
    else assert.equal(result.tick, mind ? 535 : 552);
    assert.equal(step(100), result.tick);
    if (mind) assert.ok(deployed && researched, 'the human must deploy and complete research');
    if (mode === 'full') assert.ok(ascended && frame().model.tier === 5);
    console.log(`ABI ${solo ? 'solo ' : ''}${mode} (agents and research: ${mind}): model win at tick ${result.tick}.`);
}


// Build the first network through expansion, with no level-two installations.
function districtOpening(mode, rivals) {
    const {parity} = call({op:'new_game', mode, seed:0, rivals});
    assert.equal(parity.planet_focus, 'asteroid_belt');
    assert.equal(parity.orbit_speed_percent, 50);
    const bodies = frame().bodies;
    const home = bodies.find(b => b.is_home);
    const moon = bodies.find(b => b.orbit.parent === home.id);
    const belts = bodies.filter(b => b.kind === 'asteroid_cluster');
    for (const b of [moon, ...belts]) command({type:'survey', target:b.id});
    step(moon.survey.ticks);
    command({type:'claim', target:moon.id});
    step(frame().transits.find(t => t.kind === 'claim').arrive_tick - frame().tick);
    const develop = body => {
        command(upgrade(body, 'datacenter'));
        command(upgrade(body, 'energy_producer'));
    };
    develop(moon);
    const before = frame();
    const belt = before.bodies.find(b => b.kind === 'asteroid_cluster' && !b.site);
    command({type:'claim', target:belt.id});
    step(belt.claim.ticks);
    const settled = frame();
    // Subtract network production during the trip to isolate the cost net of local stores.
    assert.ok(settled.stockpiles.volatiles < before.stockpiles.volatiles + before.income.volatiles * belt.claim.ticks);
    const mine = installation(settled.bodies.find(b => b.id === belt.id), 'mining_site');
    assert.match(mine.upgrade.reason, /Analytical/);
    assert.equal(request({op:'command',command:upgrade(belt,'mining_site')}).code, 'tier_required');
    develop(belt);
    step(20);
    command({type:'start_training'});
    return {belt, mine, settled};
}

// A belt trades starting volatiles for rare income. Its only mine upgrade must pay out.
for (const mode of ['skirmish', 'full']) {
    const {belt, mine, settled} = districtOpening(mode, []);
    const {next_income, ...focus} = mine.effect;
    assert.deepEqual(focus, {stat:'rare', current:2, next:3});
    step(frame().training.required_ticks);
    assert.equal(frame().model.tier, 2);
    command(upgrade(belt, 'mining_site'));
    step(mine.upgrade.ticks);
    assert.deepEqual(frame().bodies.find(b => b.id === belt.id).output.income, next_income);
    assert.equal(frame().income.rare, settled.income.rare + 1);
}

// Replay the same position without a raid to measure the cost of a cut during training.
call({op:'new_game', mode:'skirmish', seed:0});
const district = frame().bodies;
const homeId = district.find(b => b.is_home).id;
const moon = district.find(b => b.orbit.parent === homeId);
const barren = district.filter(b => b.kind === 'barren_world').sort((a,b) => a.survey.ticks - b.survey.ticks)[0];
// Settle the two nearby worlds in parallel so the raid arrives during training.
const nearby = [moon, barren].sort((a,b) => a.survey.ticks - b.survey.ticks);
for (const b of nearby) command({type:'survey', target:b.id});
for (const b of nearby) {
    step(b.survey.ticks - frame().tick);
    command({type:'claim', target:b.id});
}
const claims = frame().transits.filter(t => t.owner === 'you' && t.kind === 'claim');
step(Math.max(...claims.map(t => t.arrive_tick)) - frame().tick);
for (const b of nearby) {
    command(upgrade(b, 'datacenter'));
    command(upgrade(b, 'energy_producer'));
}
step(20);
command({type:'start_training'});
step(30);
const rivalMoon = district.find(b => b.kind === 'moon' && b.orbit.parent !== homeId).id;
command({type:'survey', target:rivalMoon});
step(30);
const raidFrame = frame();
const raidTarget = raidFrame.bodies.find(b => b.id === rivalMoon);
assert.ok(raidTarget.raid.enabled);
const control = call({op:'save'}).snapshot;
command({type:'raid', target:raidTarget.id});
// Seed 0 keeps the raid inside the rival’s training window with the shorter flights.
step(raidTarget.raid.ticks - 1);
assert.equal(frame().rival.training.target_tier, 2);
step(1);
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
assert.ok(cutTick < uninterrupted && uninterrupted < disrupted);
assert.deepEqual([cutTick, disrupted, uninterrupted], [202, 276, 222]);
console.log(`ABI raid cut ${raidTarget.name} at tick ${cutTick}. Easy reached Analytical at ${disrupted}, compared with ${uninterrupted} without the raid.`);

// The conquest campaign pays for its forces from a fresh human seat. Its
// timeline can also be replayed with crates/starforge-cli/conquest.sh.
function installation(body, kind) {
    return body.infrastructure?.find(i => i.kind === kind);
}
function upgrade(body, infra) {
    return {type:'upgrade', body:body.id, infra};
}

function escalationOrder(f, owned, launched) {
    if (launched || f.model.tier < 3) return;
    const track=f.research.tracks.find(t=>t.kind==='military');
    // Buy one project per age to reach the authorization for destructive salvos.
    if (readyIdleTrack(f, 'military') && track.next.level > track.level) return {type:'start_research',track:track.kind};
    const site=f.bodies.find(b=>b.id===f.rival.training?.site);
    const scout=site ?? f.bodies.find(b=>b.owner==='rival' && b.intel !== 'surveyed');
    if(scout && scout.intel!=='surveyed' && scout.survey?.enabled)return {type:'survey',target:scout.id};
    const base=owned.find(b=>b.arsenal);
    if(!base) {
        const b=owned.find(b=>installation(b,'strategic_arsenal')?.upgrade?.enabled);
        if(b)return upgrade(b,'strategic_arsenal');
        return;
    }
    const option=site?.strike?.cripple;
    if(track.level===4 && option?.enabled && base.arsenal.warheads>=Math.min(8,option.warheads_needed+3))
        return {type:'launch_strike',origin:base.id,target:site.id,warheads:base.arsenal.warheads,yield:'cripple'};
    if(base.arsenal.warheads < 8 && base.arsenal.build.enabled)return {type:'build_warhead',body:base.id};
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
}

function campaignOrder(f) {
    const home = f.bodies.find(b => b.is_home);
    const owned = f.bodies.filter(b => b.owner === 'you');
    const hub = f.bodies.find(b => b.kind === 'habitable_planet' && b.id !== home.id && b.orbit.radius === home.orbit.radius);
    if (f.model.tier === 1) return openingWarOrder(f, home, hub, owned);
    const landing = f.bodies.find(b => b.contest?.options?.land?.enabled && b.contest.forces.troops * 12 > (b.defence?.surface ?? Infinity));
    if (landing) return {type:'land', body:landing.id};
    const enemy = f.bodies.filter(b => b.owner === 'rival' && b.assault?.enabled
        && (!b.contest || b.contest.attacker === 'you' && b.contest.stage === 'blockade')
        && ['capture', 'occupation'].includes(b.assault.forecast?.result)
        && !f.transits.some(t => t.owner === 'you' && t.kind === 'fleet' && t.destination === b.id))
        .sort((a, b) => (b.orbital_slots?.used ?? 0) - (a.orbital_slots?.used ?? 0)
            || a.assault.ticks - b.assault.ticks)[0];
    if (enemy) return {type:'assault', target:enemy.id};
    if (home.units.length && home.units.every(u => u.supported.used > 0)) {
        const recon = f.bodies.filter(b => b.intel === 'obscured' && b.survey?.enabled)
            .sort((a, b) => Number(b.owner === 'rival') - Number(a.owner === 'rival')
                || a.survey.ticks - b.survey.ticks)[0];
        if (recon) return {type:'survey', target:recon.id};
    }
    for (const kind of ['shipyard_ring', 'military_works']) {
        const factory = installation(home, kind);
        if (!factory.level && factory.upgrade?.enabled) return upgrade(home, kind);
    }
    const unit = home.units.find(u => u.enabled && u.supported.used < (u.unit === 'warship' ? 8 : 6));
    if (unit) return {type:'build_unit', body:home.id, unit:unit.unit, count:1};
    if (installation(home, 'military_works').upgrade?.enabled) return upgrade(home, 'military_works');
    const military = readyIdleTrack(f, 'military');
    if (military && military.next.level > military.level) return {type:'start_research', track:'military'};
    const blockade = f.bodies.find(b => b.contest?.attacker === 'you'
        && b.contest.stage === 'blockade' && b.contest.forces.ships > 0);
    const marines = owned.filter(b => b.forces.troops > 0)
        .sort((a, b) => b.forces.troops - a.forces.troops)[0];
    if (blockade && marines
        && !owned.some(b => b.forces.ships > 0)
        && !f.transits.some(t => t.owner === 'you' && t.kind === 'fleet')) {
        return {type:'send_fleet', origin:blockade.id, target:marines.id, ships:1, troops:0};
    }
    // Mass scattered garrisons before attempting a fortified landing.
    const staging = owned.filter(b => b.forces.ships > 0)
        .sort((a, b) => b.forces.ships - a.forces.ships || b.forces.troops - a.forces.troops || a.id - b.id);
    if (staging.length > 1 && !f.transits.some(t => t.owner === 'you' && t.kind === 'fleet')) {
        return {type:'send_fleet', origin:staging[1].id, target:staging[0].id, ...staging[1].forces};
    }
    if (f.income.common < 8 && installation(home, 'mining_site').upgrade?.enabled) return upgrade(home, 'mining_site');
}

function militaryCampaign(mode = 'skirmish') {
    call({op:'new_game', seed:42, mode, rival:'easy'});
    let throughput;
    const orders = [];
    let cursor = 0;
    for (;;) {
        const f = frame(cursor);
        cursor = f.next_event_index;
        if (f.tick === comparisonTick) throughput = f.compute.throughput;
        if (f.match.outcome) {
            assert.deepEqual([f.match.outcome.winner, f.match.outcome.path], ['you', 'conquest']);
            const events = frame().events.map(e => e.kind);
            const stages = ['unit_built', 'fleet_launched', 'fleet_arrived', 'battle_started', 'battle_round', 'orbit_won', 'landing_won',
                'occupation_started', 'world_captured', 'player_defeated'];
            const capture = frame().events.findLast(e=>e.kind==='world_captured');
            const defeat = frame().events.find(e=>e.kind==='player_defeated');
            assert.deepEqual([defeat.tick, defeat.actor_id, defeat.target_id], [capture.tick, capture.target_id, capture.actor_id]);
            assert.equal(f.players.find(p=>p.defeated).worlds, 0);
            for (const stage of stages) assert.ok(events.includes(stage), stage);
            assert.equal(capture.body, f.players.find(p => p.defeated).home);
            assert.equal(f.tick, mode === 'full' ? 1196 : 1465);
            console.log(`ABI staged conquest at tick ${f.tick}, throughput ${f.compute.throughput}.`);
            if (process.env.STARFORGE_TRACE_CAMPAIGN) console.log(JSON.stringify(orders));
            return throughput;
        }
        assert.ok(f.tick < (mode === 'full' ? 4800 : 3600), 'military campaign timed out');
        const order = campaignOrder(f);
        if (order) {
            orders.push([f.tick, order]);
            command(order);
        }
        step(6);
    }
}
const comparisonTick = 480;
const warThroughput = militaryCampaign();
militaryCampaign('full');

call({op:'new_game',seed:42,mode:'skirmish',rival:'aggressor'});
step(3600);
assert.deepEqual([frame().match.outcome?.winner,frame().match.outcome?.path],['rival','conquest']);
assert.equal(frame().tick, 579);
console.log(`ABI passive human lost to Aggressor at tick ${frame().tick}.`);

modelMatch('skirmish', false);
modelMatch('skirmish', true);
modelMatch('full', true);
modelMatch('full', true, false, [], 1);

breakOccupation();
// The homeworld falls while a second, otherwise viable colony remains.
call({op:'new_game', seed:42, mode:'skirmish', rival:'standard'});
command({type:'survey', target:3});
step(18);
command({type:'claim', target:3});
step(548 - frame().tick);
const defended = frame();
assert.equal(defended.match.outcome, null);
assert.equal(defended.bodies.find(b => b.id === 3).owner, 'you');
assert.equal(defended.bodies.find(b => b.is_home).contest.remaining_ticks, 1);
step(1);
const fallen = frame();
assert.deepEqual([fallen.match.outcome.path, fallen.match.outcome.winner], ['conquest', 'rival']);
assert.equal(fallen.bodies.find(b => b.id === 3).owner, null);
assert.equal(fallen.events.find(e => e.kind === 'world_lost' && e.body === 1).tick, 549);
console.log(`ABI Standard took the homeworld at tick ${fallen.tick}. The surviving colony became neutral.`);

modelMatch("full", true, true, undefined, 13);


function exerciseSalvos(f, order) {
    assert.equal(f.research.tracks.find(t => t.kind === 'military').level, 4);
    const checkpoint=call({op:'save'}).snapshot;
    const saved=JSON.parse(checkpoint);
    const target=f.bodies.find(b=>b.id===order.target);
    const local=saved.state.locations.find(l=>l.location_id===target.id);
    const defence=local.infrastructure.filter(i=>['DefenseLattice','MilitaryWorks'].includes(i.kind) && i.condition!=='Offline')
        .reduce((sum,i)=>sum+(i.kind==='MilitaryWorks'?Math.ceil(i.tier/2):i.tier),Math.floor(local.military.forces.ships/2));
    assert.ok(defence+1<=order.warheads);
    command({...order, warheads:defence+1});
    const transit=frame().transits.find(t=>t.kind==='strike');
    step(transit.arrive_tick-f.tick);
    const events=frame(f.next_event_index).events;
    assert.ok(events.some(e=>e.kind==='strike_intercepted'), 'defender must intercept a previously penetrating salvo');
    assert.equal(transit.arrive_tick, 2648);
    console.log(`ABI announced salvo against ${target.name}: ${defence} intercepts at launch, all ${defence+1} stopped at tick ${transit.arrive_tick}.`);
    call({op:'load',snapshot:checkpoint});
    const soft=f.bodies.filter(b=>b.id!==target.id && b.owner==='rival' && b.strike?.destroy.enabled)
        .sort((a,b)=>a.strike.destroy.warheads_needed-b.strike.destroy.warheads_needed)[0];
    assert.ok(soft, 'survey a rival colony for a destruction strike');
    command({...order,target:soft.id,yield:'destroy'});
    const flight=frame().transits.find(t=>t.kind==='strike');
    step(flight.arrive_tick-f.tick);
    const dead=frame().bodies.find(b=>b.id===soft.id);
    assert.ok(dead.destroyed && !dead.claim && !dead.infrastructure);
    assert.equal(flight.arrive_tick, 2648);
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
    b.infrastructure=[];
    save.state.players[0].visibility.surveyed_location_ids.push(b.location_id);
    return b;
}
function facility(kind,tier=1) {return {kind,tier,wear:0,condition:'Operational'};}
function breakOccupation() {
    const save = tacticalSave();
    const home = save.state.locations[0], reserve = settled(save, 2);
    const hold = save.config.balance.skirmish.war.hold;
    home.military.siege = {attacker:2, forces:{ships:1,troops:1}, capture_at:hold, hold_ticks:hold};
    reserve.military.forces = {ships:3,troops:3};
    save.state.players[0].model_tier = 2;
    call({op:'load',snapshot:JSON.stringify(save)});
    const relief = {type:'send_fleet', origin:reserve.location_id, target:home.location_id, ships:3, troops:3};
    const plan = call({op:'preview',command:relief}).preview;
    assert.equal(plan.forecast.result, 'relieved');
    assert.ok(plan.enabled && plan.ticks < hold);
    command(relief);
    step(plan.ticks);
    assert.equal(frame().bodies[0].contest.stage, 'orbit_battle');
    step(plan.forecast.orbit.ticks);
    assert.equal(frame().bodies[0].contest.stage, 'surface_battle');
    step(plan.forecast.surface.ticks);
    const f = frame();
    assert.ok(f.events.some(e => e.kind === 'landing_won' && e.data?.relief && e.tick === f.tick));
    assert.ok(f.events.some(e => e.kind === 'occupation_broken' && e.tick === f.tick));
    assert.equal(f.tick, 25);
    assert.ok(f.bodies[0].connected && !f.bodies[0].contest);
    console.log(`ABI relief broke the occupation at tick ${f.tick}.`);
}

function localProduction() {
    const s=tacticalSave(),home=s.state.locations[0],refuge=settled(s,2);
    home.stockpiles={common_materials:0,volatiles:0,rare_materials:0};
    home.infrastructure.push(facility('MilitaryWorks'));
    home.military.siege={attacker:2,forces:{ships:1,troops:0},capture_at:null};
    refuge.military.forces={ships:2,troops:0};
    s.state.players[0].model_tier=2;
    call({op:'load',snapshot:JSON.stringify(s)});
    step(45);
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
    step(flight.arrive_tick-frame().tick);
    step(frame().bodies[0].contest.engagement.forecast.ticks-1);
    const cut=frame();
    step(1);
    const joined=frame();
    assert.equal(joined.bodies[0].local_stock,null);
    const delivered=joined.events.filter(e=>e.kind==='local_stock_delivered' && e.body===b.id);
    assert.equal(delivered.length,1);
    assert.equal(joined.stockpiles.common,cut.stockpiles.common+cut.income.common+cut.bodies[0].local_stock.common+cut.bodies[0].output.income.common);
    assert.equal(45 + u.ticks, 64);
    const mining = joined.bodies[0].mining.find(o => o.material === 'rare');
    command({type:'set_mining',body:b.id,material:'rare'});
    assert.deepEqual(frame().bodies[0].output.income,{common:0,volatiles:0,rare:0});
    step(mining.retool_ticks);
    assert.deepEqual(frame().bodies[0].output.income,mining.income);
    const offer=installation(joined.bodies[0],'military_works').recycle;
    command({type:'recycle',body:b.id,infra:'military_works'});
    step(offer.ticks);
    const recycled=frame(joined.next_event_index);
    assert.equal(installation(recycled.bodies[0],'military_works').level,0);
    assert.deepEqual(recycled.events.find(e=>e.kind==='infra_recycled').data.refund,offer.refund);
    console.log(`ABI isolated garrison built at tick ${45+u.ticks}. ${delivered[0].text}`);
}


localProduction();

function midBattleOrders() {
    const save = tacticalSave();
    // Keep the opposing stance fixed across these two branches of one fight.
    save.config.balance.skirmish.reaction_ticks = 600;
    save.state.players[0].model_tier = 2;
    const [home, target] = save.state.locations;
    home.military.forces = {ships:6, troops:2};
    target.military.forces = {ships:6, troops:0};
    save.state.players[0].visibility.surveyed_location_ids.push(target.location_id);
    call({op:'load',snapshot:JSON.stringify(save)});
    const body = target.location_id;
    const contest = () => frame().bodies.find(b=>b.id===body).contest;
    command({type:'send_fleet',origin:home.location_id,target:body,ships:6,troops:2});
    assert.equal(call({op:'preview',command:{type:'retreat',body}}).preview.enabled,false);
    step(frame().transits.find(t=>t.kind==='fleet').arrive_tick);
    assert.equal(frame().tick,79);
    const first = contest().engagement;
    assert.equal(first.forecast.winner,'defender');
    step(first.next_round_ticks);
    const position = call({op:'save'}).snapshot;
    const afterRound = frame().tick;
    const retreat = contest().options.retreat;
    command({type:'retreat',body});
    const escape = frame().transits.find(t=>t.kind==='fleet');
    assert.deepEqual(escape.forces,{ships:4,troops:2});
    assert.equal(escape.depart_tick,afterRound);
    assert.equal(escape.destination,retreat.destination);
    step(retreat.ticks);
    assert.ok(frame().events.some(e=>e.kind==='battle_retreat' && e.tick===afterRound));
    const returned = frame().tick;
    call({op:'load',snapshot:position});
    step(contest().engagement.forecast.ticks);
    assert.equal(contest(),null);
    const repelled = frame().tick;
    call({op:'load',snapshot:position});
    command({type:'set_stance',body,stance:'press'});
    const forecast = contest().engagement.forecast;
    assert.equal(forecast.winner,'attacker');
    step(forecast.ticks);
    assert.equal(contest().stage,'hold');
    assert.deepEqual([afterRound,returned,repelled,frame().tick],[84,163,109,109]);
    console.log(`ABI six against six. Withdrew at ${afterRound}, returned at ${returned}, steady repelled at ${repelled}, press won at ${frame().tick}.`);
}
midBattleOrders();

// A passive defender develops only the home garrison. Stop on the first public defeat or victory.
// When this budget is hit, split data that never changes within a game into its own operation.
const FRAME_BUDGET_BYTES = 96 * 1024;
function watchRivals(mode, rivals, expectedTick, seed = 42) {
    call({op: 'new_game', mode, rivals, seed});
    let cursor = 0;
    for (;;) {
        const f = frame(cursor);
        cursor = f.next_event_index;
        assert.ok(!f.players.find(p => p.you).defeated, 'the human defender survived');
        const defeated = f.events.find(e => e.kind === 'player_defeated' && e.actor_id !== f.you);
        if (defeated) {
            assert.ok(defeated.target_id && defeated.target_id !== f.you);
            assert.equal(defeated.tick, expectedTick);
            if (f.players.length === 4 && mode === 'full') {
                // Exercise the full four-player budget with two moons around each home.
                assert.equal(f.bodies.filter(b => b.kind === 'moon').length, 8);
                const bytes = Buffer.byteLength(JSON.stringify(f));
                console.log(`Late four-seat full frame: ${bytes} bytes at tick ${f.tick} (budget ${FRAME_BUDGET_BYTES}).`);
                assert.ok(bytes <= FRAME_BUDGET_BYTES, 'late frame exceeded its JSON budget');
            }
            console.log(`ABI ${f.players.length}-seat ${mode}: P${defeated.target_id} took P${defeated.actor_id}'s homeworld at tick ${defeated.tick}.`);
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
        const home = f.bodies.find(b => b.is_home && b.owner === 'you');
        const fort = home?.infrastructure.find(i => ['defense_lattice', 'military_works'].includes(i.kind)
            && i.level < 3 && i.upgrade?.enabled);
        if (fort) command(upgrade(home, fort.kind));
        step(12);
    }
}
// Standard picks Gradient Accumulation to close its training throughput gap.
watchRivals('skirmish', ['easy', 'standard'], 720);
assert.deepEqual(JSON.parse(call({op:'save'}).snapshot).state.players[2].research.completed.training, ['training_2_alt']);
watchRivals('full', ['easy', 'aggressor', 'easy'], 781, 9);
modelMatch('skirmish', true, false, ['aggressor', 'aggressor', 'aggressor'], 3);
