import assert from 'node:assert/strict';
export function client(module) {
    const { memory, sf_alloc, sf_call, sf_free, sf_last_len } = new WebAssembly.Instance(module, {}).exports;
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
    const request = (message) => callRaw(new TextEncoder().encode(JSON.stringify(message)));
    function call(message) {
        const response = request(message);
        assert.equal(response.ok, true, response.message);
        return response;
    }
    function match(op, body) {
        const reply = request({ op, body });
        assert.equal(reply.status, 200, JSON.stringify(reply.body ?? reply));
        return reply.body;
    }
    const frame = (events_from = 0) => call({ op: 'frame', events_from }).frame;
    const command = (command) => call({ op: 'command', command });
    const step = (ticks) => call({ op: 'step', ticks }).tick;

    return { request, match, call, callRaw, command, frame, step };
}
