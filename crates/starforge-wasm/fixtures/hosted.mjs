import assert from 'node:assert/strict';
import { groups } from './names.mjs';
import { call, fixtures, match, reached, request } from './state.mjs';
import { defeatOrders, victoryOrders } from './hosted-orders.mjs';

const seed = 482913;
const code = 'c0ffee42';
const mode = 'skirmish';
const notes = {
    'hs-lobby-host': 'Ada hosts. Grace has joined, seat three is open and seat four is a Standard bot.',
    'hs-lobby-guest': 'Grace waits in the lobby. Ada is connected and seat three is open.',
    'hs-code': 'The page has yet to join. Ada is in the lobby. Join with c0ffee42.',
    'hs-full': 'The page has yet to join. Ada and Grace hold both human seats in a running match.',
    'hs-paused': 'Grace sees the match Ada paused at tick 210.',
    'hs-disconnected': 'Ada hosts a running match. Grace stays disconnected.',
    'hs-lost': 'Ada loses the link 1.5 seconds after load. It returns eight seconds later.',
    'hs-defeated': 'Ada captured Grace’s homeworld. Grace can reconnect and watch the surviving seats play.',
    'hs-result': 'Grace sees the result. Ada reached Strategic and won by model victory.',
};
const info = () => match('table_info');
const poll = (token) => match('table_call', { token, request: { op: 'frame', events_from: 0 } });
const control = (token, action) => match('table_control', { token, action });
const forceConnection = (seat, connected) => call({ op: 'table_dev_set_connected', seat, connected });
const advance = (ms) => call({ op: 'table_advance', ms }).tick;

// Each wake handles at most three ticks. Preserve the host's real debt rule during fast-forward.
function ticks(count) {
    while (count > 0) {
        const batch = Math.min(count, 3);
        advance(batch * 1000);
        count -= batch;
    }
}

function play(token, orders, end) {
    let now = 0;
    for (const [tick, command] of orders) {
        ticks(tick - now);
        match('table_call', { token, request: { op: 'command', command } });
        now = tick;
    }
    ticks(end - now);
}

function checkPreset(name, publicInfo, frame, page, hostToken) {
    const { seats, state, tick } = publicInfo;
    assert.equal(seats[0].name, 'Ada');
    assert.equal(seats[0].host, true);
    assert.equal(seats.at(-1).personality, 'standard');
    assert.equal(publicInfo.code_required, name === 'hs-code');
    const refusal = (op, body) => request({ op, body });
    switch (name) {
        case 'hs-lobby-host':
        case 'hs-lobby-guest':
            assert.deepEqual([state, tick, page.seat, page.host], ['lobby', 0, name === 'hs-lobby-host' ? 1 : 2, name === 'hs-lobby-host']);
            assert.deepEqual(seats.map(s => [s.claimed, s.connected]), [[true, true], [true, true], [false, false], [true, false]]);
            assert.equal(seats[1].name, 'Grace');
            break;
        case 'hs-code':
            assert.deepEqual([page, state, seats[1].claimed], [null, 'lobby', false]);
            assert.equal(refusal('table_join', { name: 'Visitor' }).body.code, 'bad_code');
            assert.equal(match('table_join', { name: 'Visitor', code }).seat, 2);
            break;
        case 'hs-full':
            assert.deepEqual([page, state, tick], [null, 'running', 45]);
            assert.ok(seats.every(s => s.claimed));
            assert.equal(refusal('table_join', { name: 'Visitor' }).body.code, 'full');
            break;
        case 'hs-paused':
            assert.deepEqual([page.seat, state, tick, advance(3000)], [2, 'paused', 210, 210]);
            break;
        case 'hs-disconnected':
            assert.deepEqual([page.seat, state, seats[1].name, seats[1].connected], [1, 'running', 'Grace', false]);
            break;
        case 'hs-lost': {
            assert.deepEqual([page.seat, state], [1, 'running']);
            advance(1499);
            assert.equal(info().tick, tick + 1);
            advance(1);
            const offline = { ok: false, code: 'offline', message: 'Failed to fetch' };
            for (const op of ['table_info', 'table_join', 'table_control', 'table_call']) {
                assert.deepEqual(refusal(op, {}), offline);
            }
            advance(7999);
            assert.deepEqual(refusal('table_info'), offline);
            advance(1);
            assert.ok(info().tick > tick + 1);
            break;
        }
        case 'hs-defeated':
            assert.equal(state, 'running');
            assert.equal(frame.players.find(p => p.you).defeated, true);
            assert.equal(frame.players.filter(p => !p.defeated).length, 2);
            assert.ok(frame.events.some(e => e.kind === 'world_lost' && e.actor_id === 1 && e.target_id === page.seat));
            break;
        case 'hs-result': {
            const { tracks } = poll(hostToken).frame.research;
            assert.deepEqual(tracks.find(t => t.kind === 'training').completed, ['training_2_alt']);
            assert.deepEqual([state, frame.match.outcome.path, frame.match.outcome.winner_id, page.seat], ['finished', 'model', 1, 2]);
            break;
        }
    }
    // Start/resume a disposable copy for the 30-tick check. A finished match stays frozen.
    if (state === 'lobby') control(hostToken, 'start');
    if (state === 'paused') control(hostToken, 'resume');
    const before = info().tick;
    ticks(30);
    assert.equal(info().tick, before + (state === 'finished' ? 0 : 30));
}

export function hosted() {
    for (const [name, label] of Object.entries(groups.hosted)) {
        const lobby = name.startsWith('hs-lobby-') || name === 'hs-code';
        const seats = lobby ? ['human', 'human', 'human', 'standard'] : ['human', 'human', 'standard'];
        call({ op: 'table_create', mode, seed, seats, code: name === 'hs-code' ? code : null });
        const host = match('table_join', { name: 'Ada', code });
        const guest = name === 'hs-code' ? null : match('table_join', { name: 'Grace' });
        const page = ['hs-code', 'hs-full'].includes(name) ? null :
            ['hs-lobby-host', 'hs-disconnected', 'hs-lost'].includes(name) ? host : guest;
        if (host !== page) forceConnection(host.seat, true);
        if (guest && guest !== page) forceConnection(guest.seat, name !== 'hs-disconnected');
        if (!lobby) {
            control(host.token, 'start');
            if (name === 'hs-defeated') play(host.token, defeatOrders, 720);
            else if (name === 'hs-result') play(host.token, victoryOrders, 739);
            else ticks(name === 'hs-paused' ? 210 : name === 'hs-full' ? 45 : 40);
            if (name === 'hs-paused') control(host.token, 'pause');
            if (name === 'hs-lost') call({ op: 'table_dev_outage', ms: 8000, after_ms: 1500 });
        }

        // The two pre-join screens intentionally have no page credential. Verify the host's frame on those copies.
        const viewer = page ?? host;
        const before = poll(viewer.token);
        const snapshot = call({ op: 'table_save' }).snapshot;
        call({ op: 'table_load', snapshot });
        const publicInfo = info();
        const after = poll(viewer.token);
        assert.deepEqual(after, before, name);
        assert.deepEqual(after.info, publicInfo);
        assert.deepEqual([after.frame.you, after.frame.tick], [viewer.seat, publicInfo.tick]);
        checkPreset(name, publicInfo, after.frame, page, host.token);
        fixtures.set(name, {
            name, group: 'hosted', label, note: notes[name], mode, rivals: ['standard'], focus: null,
            tick: publicInfo.tick, kind: 'table', seat: page?.seat ?? null, token: page?.token ?? null, snapshot,
        });
        reached.set(name, 'played');
    }
}
