import { start, step, command, frame, record, row, body, snapshot, restore, until } from './state.mjs';

export function opening() {
    start('opening');
    record(
        'opening',
        1,
        'Helios begins at tick zero with 30 free throughput.',
        (f) => f.tick === 0 && f.compute.free === 30,
    );
    command({ type: 'survey', target: 4 });
    const flight = (kind, ticks) => (f) =>
        f.transits.some((t) => t.kind === kind && t.destination === 4 && t.arrive_tick - f.tick === ticks);
    step(2);
    record('probe', 4, 'The survey probe arrives in three ticks.', flight('survey', 3));
    step(2);
    record('reveal', 4, 'The probe reveals the moon on the next tick.', flight('survey', 1));
    step(1);
    record(
        'surveyed',
        4,
        'The surveyed high-energy moon can now be claimed.',
        (_, b) => b.traits.energy_potential === 'high' && b.claim.enabled,
    );
    command({ type: 'claim', target: 4 });
    const eta = frame().transits[0].arrive_tick;
    record(
        'claiming',
        4,
        `The colony package arrives in ${eta - frame().tick} ticks.`,
        flight('claim', eta - frame().tick),
    );
    step(eta - frame().tick - 1);
    record('arrival', 4, 'The colony package arrives in one tick.', flight('claim', 1));
    step(1);
    record(
        'colony',
        4,
        'Two owned worlds now have connected relays.',
        (f) => f.bodies.filter((b) => b.owner === 'you' && b.connected).length === 2,
    );
    step(38 - frame().tick);
    command({ type: 'upgrade', body: 4, infra: 'datacenter' });
    step(8);
    record(
        'upgrading',
        4,
        `The datacenter upgrade has ${row(body(4), 'datacenter').project.remaining_ticks} ticks remaining.`,
        (_, b) => row(b, 'datacenter').project.remaining_ticks > 0,
    );
    step(12);
    command({ type: 'upgrade', body: 4, infra: 'energy_producer' });
    step(14);
    record(
        'bottleneck',
        1,
        'Energy limits the new 70 capacity to 40 throughput.',
        (f) => f.compute.capacity === 70 && f.compute.throughput === 40 && f.compute.limiter === 'energy',
    );
    step(6);
    record(
        'ready',
        1,
        'The 70 throughput network can start training.',
        (f) => f.training_option.enabled && f.compute.throughput === 70,
    );
    const ready = snapshot();
    command({ type: 'start_training' });
    step(38);
    record(
        'training',
        1,
        `Training has completed 38 ticks of its ${frame().training.required_ticks}-tick run.`,
        (f) => f.training.progress_ticks === 38 && !f.training.stalled,
    );
    step(frame().training.required_ticks - frame().training.progress_ticks - 3);
    record(
        'complete',
        1,
        'Analytical completes in three ticks.',
        (f) => f.training.required_ticks - f.training.progress_ticks === 3,
    );
    step(3);
    record(
        'endcard',
        null,
        `The opening ends at Analytical on tick ${frame().tick}.`,
        (f) => f.opening.finished && f.tick === 138,
    );
    restore(ready);
    // Repair both datacenters, then time the run so generator wear stalls it.
    step(950 - frame().tick);
    record('damaged', 1, 'The degraded level-one datacenter offers a repair.', (_, b) => {
        const dc = row(b, 'datacenter');
        return dc.level === 1 && dc.condition === 'degraded' && dc.repair?.enabled;
    });
    command({ type: 'repair', body: 1, infra: 'datacenter' });
    command({ type: 'repair', body: 4, infra: 'datacenter' });
    step(84);
    command({ type: 'start_training' });
    until((f) => f.training?.stalled, frame().training.required_ticks, 4);
    record(
        'stalled',
        4,
        'Both generators have degraded. Training stalls at 42 ticks with 50 energy and 60 throughput required.',
        (f) =>
            f.training.stalled &&
            f.training.progress_ticks === 42 &&
            f.training.required_throughput === 60 &&
            f.compute.energy === 50 &&
            f.bodies
                .filter((b) => b.owner === 'you')
                .every((b) => row(b, 'energy_producer').condition === 'degraded'),
    );
}
