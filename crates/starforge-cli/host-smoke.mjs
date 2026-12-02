// Verify the actual listener, not a mock HTTP transport. Port 0 lets the OS reserve the port atomically.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const root = await mkdtemp(join(tmpdir(), 'starforge-host-'));
await writeFile(join(root, 'index.html'), '<title>Starforge host smoke</title>');
const child = spawn(process.argv[2] ?? 'target/release/starforge-cli',
    ['host', '--humans', '2', '--bots', 'standard', '--seed', '42', '--port', '0', '--web', root],
    {stdio:['ignore','pipe','inherit']});
const exited = once(child, 'exit');
let output = '';
child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
try {
    const deadline = Date.now() + 10000;
    let base;
    while (!(base = output.match(/^Open (http:\/\/127\.0\.0\.1:\d+)\//m)?.[1])) {
        assert.equal(child.exitCode, null, 'host exited before printing its address');
        assert.ok(Date.now() < deadline, 'host startup timed out');
        await delay(25);
    }
    async function post(path, data) {
        const response = await fetch(base + path, {method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify(data), signal:AbortSignal.timeout(3000)});
        const reply = await response.json();
        assert.ok(response.ok && reply.ok, JSON.stringify(reply));
        return reply;
    }
    const asset = await fetch(base + '/', {signal:AbortSignal.timeout(3000)});
    assert.match(asset.headers.get('content-type'), /text\/html/);
    assert.match(await asset.text(), /Starforge host smoke/);
    const host = await post('/match/join', {name:'One'});
    const guest = await post('/match/join', {name:'Two'});
    assert.equal(host.host, true);
    assert.equal(guest.seat, 2);
    assert.notEqual(host.token, guest.token);
    const control = (action, speed) => post('/match/control', {token:host.token, action, speed});
    const call = (seat, request) => post('/match/call', {token:seat.token, request});
    const frame = async seat => (await call(seat, {op:'frame',events_from:0})).frame;
    await control('start');
    for (const [viewer, other] of [[host,guest],[guest,host]]) {
        const f = await frame(viewer);
        assert.equal(f.you, viewer.seat);
        const home = f.bodies.find(b => b.owner_id === f.you);
        assert.ok(home.infrastructure);
        const enemy = (await frame(other)).bodies.find(b => b.id === home.id);
        assert.equal(enemy.infrastructure, null);
        assert.equal(enemy.defence, null);
        const target = f.bodies.find(b => b.orbit.parent === home.id).id;
        await call(viewer, {op:'command',command:{type:'survey',target}});
        assert.ok((await frame(viewer)).events.some(e => e.kind === 'survey_launched' && e.body === target));
        assert.ok(!(await frame(other)).events.some(e => e.kind === 'survey_launched' && e.body === target));
    }
    await control('speed', 4);
    const until = Date.now() + 5000;
    while ((await frame(guest)).tick < 2) {
        assert.ok(Date.now() < until, 'clock did not advance');
        await delay(50);
    }
    const {info} = await control('pause');
    await delay(350);
    assert.equal((await frame(guest)).tick, info.tick);
    console.log(`Two humans and a bot, private frames and commands, tick ${info.tick}, shared pause verified over HTTP.`);
} finally {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await exited;
    await rm(root, {recursive:true, force:true});
}
