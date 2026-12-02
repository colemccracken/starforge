// rustc exports these two allocator globals for other Wasm runtimes. Remove
// their export entries while retaining the globals and all internal indices.
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const bytes = readFileSync(process.argv[2]);
let cursor = 8;
function readUint() {
    let value = 0;
    for (let shift = 0; shift < 35; shift += 7) {
        const byte = bytes.readUInt8(cursor++);
        value += (byte & 127) * 2 ** shift;
        if (byte < 128) return value;
    }
    throw new Error('Invalid unsigned LEB128');
}
function encodeUint(value) {
    const out = [];
    while (value >= 128) {
        out.push((value % 128) + 128);
        value = Math.floor(value / 128);
    }
    return Buffer.from([...out, value]);
}
const parts = [bytes.subarray(0, cursor)];
while (cursor < bytes.length) {
    const start = cursor;
    const id = bytes[cursor++];
    const size = readUint();
    const end = cursor + size;
    if (id === 7) {
        const entries = [];
        const count = readUint();
        for (let i = 0; i < count; i++) {
            const entry = cursor;
            const length = readUint();
            const name = bytes.toString('utf8', cursor, cursor + length);
            cursor += length + 1; // name and external kind
            readUint(); // function, memory or global index
            if (!['__data_end', '__heap_base'].includes(name)) entries.push(bytes.subarray(entry, cursor));
        }
        assert.equal(cursor, end);
        const payload = Buffer.concat([encodeUint(entries.length), ...entries]);
        parts.push(Buffer.from([id]), encodeUint(payload.length), payload);
    } else {
        parts.push(bytes.subarray(start, end));
        cursor = end;
    }
}
const output = Buffer.concat(parts);
const module = new WebAssembly.Module(output);
assert.deepEqual(WebAssembly.Module.imports(module), []);
assert.deepEqual(WebAssembly.Module.exports(module).map(e => e.name).sort(),
    ['memory', 'sf_alloc', 'sf_call', 'sf_free', 'sf_last_len']);
writeFileSync(process.argv[3], output);
console.log(`Packaged ${output.length} bytes, zero imports, four ABI functions and memory`);
