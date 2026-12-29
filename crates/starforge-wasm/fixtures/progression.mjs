import {
    start,
    step,
    command,
    frame,
    record,
    edit,
    body,
    until,
    settle,
    see,
    level,
    cut,
    player,
    home,
    loc,
    transit,
    established,
    outcome,
    snapshot,
    restore,
} from './state.mjs';

export const tableRivals = ['easy', 'standard', 'aggressor'];
export function starts() {
    for (const [name, mode, rivals] of [
        ['sk-start', 'skirmish', ['easy']],
        ['war-start', 'full', ['standard']],
        ['full-start', 'full', ['easy']],
        ['tb-start', 'full', tableRivals],
        ['solo-start', 'full', []],
        ['solo-fresh', 'full', []],
    ]) {
        start(mode, rivals);
        record(
            name,
            null,
            `A fresh ${mode} game has ${rivals.length + 1} occupied ${rivals.length ? 'seats' : 'seat'} at tick zero.`,
            (f) => f.tick === 0 && f.players.length === rivals.length + 1,
        );
    }
}
const deploy = (agent) => command({ type: 'deploy_agent', agent });
const research = (track) => command({ type: 'start_research', track });
function researchBase() {
    // A habitable focus supplies an unguarded colony with standard compute and power.
    start('skirmish', ['easy'], 2);
    edit((s) => {
        established(s);
        const base = home(s, 1);
        const moon = loc(s, 3);
        settle(s, moon, 1);
        level(moon, 'Datacenter', 1);
        level(moon, 'EnergyProducer', 1);
        level(base, 'ComputePlatform', 2);
        level(base, 'SolarArray', 2);
        const extra = s.state.locations.find(
            (l) => l.kind === 'HabitablePlanet' && !l.controller && !l.hostile_remnant,
        );
        settle(s, extra, 1);
        level(extra, 'EnergyProducer', 2);
        level(extra, 'Datacenter', 2);
    });
    step(1);
    return frame().bodies.find((b) => b.owner === 'you' && !b.is_home && b.id !== 3).id;
}
// Fill developed worlds to their legal local caps, then pay for the run through the ABI.
function developed(mode, rivals, tier) {
    start(mode, rivals);
    edit((s) => {
        established(s, tier);
        const p = player(s, 1);
        if (tier >= 3) p.research.levels = { inference: 3 };
        const candidates = s.state.locations.filter(
            (l) =>
                !l.controller &&
                !l.hostile_remnant &&
                ['HabitablePlanet', 'VolcanicWorld', 'IceWorld', 'Moon'].includes(l.kind),
        );
        for (const l of candidates) {
            settle(s, l, 1);
            const role = s.config.balance.world_roles[l.kind];
            const cap = (k) => Math.min(tier, role?.family_caps?.[k] ?? role?.level_cap ?? 4);
            level(l, 'EnergyProducer', cap('EnergyProducer'));
            level(l, 'Datacenter', cap('Datacenter'));
        }
        if (tier === 2) {
            for (const site of [home(s, 1), candidates[0]]) {
                level(site, 'ComputePlatform', 2);
                level(site, 'SolarArray', 2);
            }
        }
        if (tier === 4) level(home(s, 1), 'AscensionComplex', 4);
    });
    step(1);
}
export function mind() {
    const extra = researchBase();
    record(
        'mind-agents',
        null,
        'Analytical has six available roles and no agents deployed.',
        (f) =>
            f.model.tier === 2 &&
            f.agents.length === 6 &&
            f.agents.every((a) => !a.active && a.deploy.enabled),
    );
    const base = snapshot();
    const four = ['maintenance_overseer', 'research_director', 'scout_director', 'logistics_coordinator'];
    four.forEach(deploy);
    deploy('battle_coordinator');
    const sever = () => {
        edit((s) => cut(s, loc(s, extra)));
        step(1);
    };
    sever();
    record(
        'mind-suspended',
        extra,
        'Cutting the colony relay suspends the fifth agent, the Battle Coordinator.',
        (f) =>
            f.agents.filter((a) => a.suspended).length === 1 &&
            f.agents.find((a) => a.kind === 'battle_coordinator').suspended,
    );
    restore(base);
    research('inference');
    step(8);
    record(
        'mind-research',
        null,
        'Adaptive Power Routing has completed eight research ticks.',
        (f) => f.research.active?.progress_ticks === 8 && !f.research.active.paused,
    );
    restore(base);
    four.forEach(deploy);
    research('military');
    step(2);
    sever();
    record(
        'mind-paused',
        extra,
        'The cut relay pauses Self-Play Tactics with its progress intact.',
        (f) => f.research.active?.paused && f.research.active.progress_ticks > 0,
    );
    restore(base);
    const tracks = [
        'inference',
        'defense',
        'economy',
        'training',
    ];
    tracks.forEach(research);
    step(4);
    sever();
    record(
        'mind-parallel',
        null,
        'Three projects run and the fourth, Mixed Precision, is paused.',
        (f) =>
            f.research.projects.length === 4 &&
            f.research.projects.filter((p) => !p.paused).length === 3 &&
            f.research.projects[3].paused,
    );
    developed('skirmish', ['easy'], 2);
    deploy('maintenance_overseer');
    deploy('scout_director');
    research('inference');
    command({ type: 'start_training' });
    step(3);
    const training = snapshot();
    edit((s) => {
        for (const l of s.state.locations.filter((l) => l.controller === 1 && !l.homeworld_of)) cut(s, l);
    });
    step(1);
    record(
        'mind-contest',
        1,
        'Training stalls, both agents suspend and the research project pauses.',
        (f) =>
            f.training?.stalled &&
            f.agents.filter((a) => a.suspended).length === 2 &&
            f.research.active.paused,
    );
    restore(training);
    step(frame().training.required_ticks - frame().training.progress_ticks - 3);
    record(
        'mind-tierup',
        null,
        'The run to Strategic has three ticks left.',
        (f) => f.training.target_tier === 3 && f.training.required_ticks - f.training.progress_ticks === 3,
    );
    step(3);
    outcome('sk-won-model', 1, 'model');

    developed('full', ['easy'], 3);
    edit((s) => {
        player(s, 1).research.levels = { economy: 1 };
    });
    step(1);
    record(
        'mind-choices',
        null,
        'Twenty Analytical projects are ready. Research any one to open that track’s Strategic projects.',
        (f) => f.research.tracks.every(t => t.options.filter(o => o.level === 2 && o.enabled).length === 4),
    );

    command({ type: 'start_research', track: 'training', technology: 'training_2' });
    step(6);
    command({ type: 'start_research', track: 'training', technology: 'training_2_alt' });
    step(4);
    record(
        'mind-same-track',
        null,
        'Mixed Precision and Gradient Accumulation are running together. Two more Analytical Training projects are available.',
        (f) => {
            const [first, second] = f.research.projects;
            const training = f.research.tracks.find(t => t.kind === 'training');
            return f.research.projects.length === 2 &&
                first.technology === 'training_2' && first.progress_ticks === 10 &&
                second.technology === 'training_2_alt' && second.progress_ticks === 4 &&
                f.compute.research === first.throughput + second.throughput &&
                training.options.filter(o => o.level === 2 && o.enabled).length === 2;
        },
    );

    developed('full', ['easy'], 4);
    edit((s) => {
        player(s, 1).research.levels = { economy: 3, training: 3, inference: 3, defense: 3, military: 3 };
    });
    step(1);
    record(
        'mind-paths',
        null,
        'All twenty Transcendent projects are ready across five tracks. Unfinished earlier projects remain available.',
        (f) => f.research.tracks.every(t => t.options.filter(o => o.level === 4 && o.enabled).length === 4),
    );
}
export function progression() {
    start('skirmish');
    until((f) => f.rival?.training && f.rival.training.progress_ticks === null, 650, 8);
    record(
        'sk-rival-run',
        null,
        'The rival announces Analytical while its progress remains private.',
        (f) => f.rival.training?.target_tier === 2 && f.rival.training.progress_ticks === null,
    );
    command({ type: 'survey', target: 2 });
    until(
        (f) => f.rival?.training?.target_tier === 3 && f.bodies.find((b) => b.id === 2).intel === 'surveyed',
        1600,
        8,
    );
    record(
        'sk-rival-known',
        2,
        'Surveyed rival territory reveals progress on the run to Strategic.',
        (f) => f.rival.training.target_tier === 3 && f.rival.training.progress_ticks !== null,
    );
    step(500);
    outcome('sk-lost-model', 2, 'model');
    start('full');
    until((f) => f.rival?.training?.kind === 'ascension', 3500, 20);
    record(
        'full-rival-asc',
        frame().rival.training.site,
        `The rival has announced its ${frame().rival.training.required_ticks}-tick ascension and its site.`,
        (f) =>
            f.rival.training.kind === 'ascension' &&
            f.rival.training.site !== null &&
            f.rival.training.required_ticks === 300,
    );
    step(500);
    outcome('full-lost', 2, 'model');
    for (const [mode, rivals, tier, win] of [
        ['full', ['easy'], 4, 'full-won'],
        ['full', [], 4, 'solo-won'],
        ['skirmish', tableRivals, 2, 'tb-won-model'],
    ]) {
        developed(mode, rivals, tier);
        const site = frame().training_option.site;
        if (win === 'full-won')
            record(
                'full-complex',
                site,
                'The working complex can begin the final training run.',
                (f) =>
                    f.training_option.enabled &&
                    f.training_option.kind === 'ascension' &&
                    f.training_option.site === site,
            );
        command({ type: 'start_training' });
        step(10);
        if (win === 'full-won') {
            record(
                'full-ascending',
                site,
                'Ascension has progressed ten ticks at the connected complex.',
                (f) =>
                    f.training.kind === 'ascension' &&
                    f.training.progress_ticks === 10 &&
                    !f.training.stalled,
            );
            const active = snapshot();
            edit((s) => cut(s, loc(s, site)));
            step(1);
            record(
                'full-interrupted',
                site,
                'A raid cuts the site and stalls ascension with its progress saved.',
                (f, b) =>
                    b.disconnected &&
                    f.training.kind === 'ascension' &&
                    f.training.stalled &&
                    f.training.progress_ticks > 0,
            );
            restore(active);
        }
        step(frame().training.required_ticks - frame().training.progress_ticks);
        outcome(win, 1, 'model', site);
    }
    start('skirmish', ['easy', 'easy']);
    until((f) => f.match.outcome !== null, 3000, 32);
    outcome('tb-lost-model', frame().match.outcome.winner_id, 'model');
}
export function exploration() {
    start('skirmish');
    const remnant = JSON.parse(snapshot()).state.locations.find((l) => l.hostile_remnant).location_id;
    command({ type: 'survey', target: remnant });
    until((f) => body(remnant, f).pacify?.enabled, 50);
    record(
        'sk-remnant',
        remnant,
        'A survey finds the dormant array and a remnant that can be pacified.',
        (_, b) => b.traits.remnant && b.site?.kind === 'dormant_array' && b.pacify.enabled,
    );
    start('skirmish');
    command({ type: 'survey', target: 3 });
    step(10);
    edit((s) => {
        s.state.tick_id = 600;
        see(s, 2, 3);
        transit(s, 'Claim', home(s, 2), loc(s, 3), 9);
    });
    step(1);
    record(
        'sk-contested',
        3,
        'A visible rival colony package approaches the surveyed, claimable moon.',
        (f, b) =>
            b.claim.enabled &&
            f.transits.some((t) => t.kind === 'claim' && t.owner === 'rival' && t.destination === 3),
    );
    start('skirmish');
    // Sample ordinary quotes on surveyed inner orbits. The engine chooses the window.
    for (const {id} of frame().bodies.filter((b) => b.id >= 8)) {
        if (body(id).survey?.enabled) command({ type: 'survey', target: id });
    }
    const candidate = (f) => f.bodies.find((b) => b.claim?.enabled && b.claim.window?.wait_ticks > 0);
    const f = until(candidate, 750, 2);
    const b = candidate(f);
    record(
        'sk-window',
        b.id,
        `Waiting ${b.claim.window.wait_ticks} ticks reduces the claim flight from ${b.claim.ticks} to ${b.claim.window.best_ticks}.`,
        (_, b) => b.claim.enabled && b.claim.window?.best_ticks < b.claim.ticks,
    );
    start('skirmish');
    edit((s) => {
        established(s, 1);
        for (const id of [3, 4]) {
            const l = loc(s, id);
            settle(s, l, 1);
            level(l, 'EnergyProducer', 1);
            level(l, 'Datacenter', 1);
        }
        player(s, 2).model_tier = 2;
        see(s, 2, 3);
    });
    step(1);
    command({ type: 'start_training' });
    edit((s) =>
        transit(s, 'Raid', home(s, 2), loc(s, 3), 3, {
            force: s.config.balance.skirmish.conflict.raid_strength,
        }),
    );
    step(1);
    record(
        'sk-raid-inbound',
        3,
        'A rival raid is two ticks from your connected colony.',
        (f, b) =>
            b.connected &&
            f.transits.some((t) => t.kind === 'raid' && t.owner === 'rival' && t.destination === 3),
    );
    step(2);
    record(
        'sk-relay-cut',
        3,
        'The raid cuts a required colony and stalls training.',
        (f, b) => b.disconnected && b.relay.restore_ticks > 0 && f.training.stalled,
    );
    start('full', []);
    edit((s) => {
        established(s);
        for (const id of [3, 4, 7, 10]) settle(s, loc(s, id), 1);
        level(home(s, 1), 'SolarArray', 2);
        level(home(s, 1), 'ComputePlatform', 2);
        see(s, 1, s.state.locations.find((l) => l.hostile_remnant).location_id);
    });
    step(1);
    deploy('maintenance_overseer');
    deploy('economic_optimizer');
    research('training');
    const target = frame().bodies.find((b) => b.pacify?.enabled);
    command({ type: 'pacify', target: target.id });
    step(2);
    record(
        'solo-midgame',
        target.id,
        'Five solo colonies support two agents, research and a pacification expedition.',
        (f) =>
            f.players.length === 1 &&
            f.players[0].worlds === 5 &&
            f.agents.filter((a) => a.active).length === 2 &&
            f.research.active &&
            f.transits.some((t) => t.kind === 'pacify' || t.kind === 'pacification'),
    );
}
