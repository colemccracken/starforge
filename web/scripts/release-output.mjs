// Finish a release build for Vercel's prebuilt output (Build Output API v3).
// `vite build` has already written the site to .vercel/output/static; this
// refuses a build without its engine and writes the output's config.
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = new URL("../.vercel/output/", import.meta.url).pathname;
const site = join(out, "static");

function fail(why) {
  console.error(`release: ${why}`);
  process.exit(1);
}

let wasm;
try {
  wasm = readFileSync(join(site, "starforge.wasm"));
} catch {
  fail("no starforge.wasm in the build. Run `make wasm` at the repo root first.");
}
if (wasm.length < 8 || wasm.readUInt32BE(0) !== 0x0061736d) fail("starforge.wasm is not a WebAssembly module.");
try {
  new WebAssembly.Module(wasm);
} catch (err) {
  fail(`starforge.wasm does not compile: ${err.message}`);
}

const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const files = walk(site);
const maps = files.filter((f) => f.endsWith(".map"));
if (maps.length) fail(`source maps in a release build: ${maps.map((f) => f.slice(site.length + 1)).join(", ")}`);
// engine fixtures are dev data (served by the dev server only): never published
const fixtures = files.filter((f) => /(^|\/)(__)?fixtures(\/|$)/.test(f.slice(site.length + 1)));
if (fixtures.length) fail(`engine fixtures in a release build: ${fixtures.map((f) => f.slice(site.length + 1)).join(", ")}`);
for (const need of ["index.html", "favicon.svg", "conquest-guide.html"]) {
  if (!files.includes(join(site, need))) fail(`${need} is missing from the build.`);
}

writeFileSync(
  join(out, "config.json"),
  JSON.stringify(
    {
      version: 3,
      routes: [
        // hashed by Vite, so safe to keep forever; everything else revalidates
        { src: "/assets/(.*)", headers: { "cache-control": "public, max-age=31536000, immutable" }, continue: true },
        { src: "/tech-tree/?$", dest: "/index.html" },
        { handle: "filesystem" },
      ],
    },
    null,
    2,
  ) + "\n",
);

const bytes = files.reduce((n, f) => n + statSync(f).size, 0);
console.log(`release: ${files.length} files, ${(bytes / 1024 / 1024).toFixed(1)} MB, engine ${(wasm.length / 1024).toFixed(0)} KB, in web/.vercel/output`);
