// node fixtures.mjs <packaged-module.wasm> <output-directory>
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixtures, reached } from './fixtures/state.mjs';
import { opening } from './fixtures/opening.mjs';
import { starts, mind, progression, exploration } from './fixtures/progression.mjs';
import { groups } from './fixtures/names.mjs';
import { escalation, mining } from './fixtures/escalation.mjs';
import { table } from './fixtures/table.mjs';
import { hosted } from './fixtures/hosted.mjs';
import { war } from './fixtures/war.mjs';
const out = process.argv[3];
assert.ok(out, 'Supply the module path and fixture output directory.');
opening();
starts();
mind();
progression();
exploration();
war();
escalation();
mining();
table();
hosted();
// Validate every save before publishing the index.
mkdirSync(out, { recursive: true });
const index = [];
const names = Object.values(groups).flatMap((group) => Object.keys(group));
assert.deepEqual([...fixtures.keys()].sort(), [...names].sort(), 'Named fixture coverage');
for (const name of names) {
    const fixture = fixtures.get(name);
    const { snapshot, ...entry } = fixture;
    index.push(entry);
    writeFileSync(join(out, entry.name + '.json'), JSON.stringify(fixture) + '\n');
    console.log(`| ${entry.name} | ${reached.get(entry.name)} | ${entry.note} |`);
}
writeFileSync(join(out, 'index.json'), JSON.stringify(index, null, 2) + '\n');
console.log(`${index.length} engine fixtures loaded, checked and stepped.`);
