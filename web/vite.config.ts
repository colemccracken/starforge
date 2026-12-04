import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));

/**
 * Engine fixtures (`make fixtures` writes web/fixtures/*.json), served by the
 * dev server at /__fixtures/ and nowhere else: the folder is not in public/,
 * so no build copies it.
 */
function fixtures(): Plugin {
  return {
    name: "starforge-fixtures",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__fixtures", (req, res) => {
        const file = decodeURIComponent((req.url ?? "/").split("?")[0]!.replace(/^\/+/, ""));
        const send = (status: number, body: string | Buffer, type = "application/json") => {
          res.statusCode = status;
          res.setHeader("content-type", type);
          res.setHeader("cache-control", "no-store");
          res.end(body);
        };
        // a fixture is one flat file name: nothing that could leave the folder
        if (!/^[a-z0-9][a-z0-9-]*\.json$/.test(file)) return send(404, "not a fixture", "text/plain");
        readFile(join(FIXTURES, file)).then(
          (body) => send(200, body),
          () => send(404, "no such fixture", "text/plain"),
        );
      });
    },
  };
}

export default defineConfig({
  oxc: {
    jsx: { runtime: "automatic", importSource: "preact" },
  },
  plugins: [fixtures()],
  server: { port: 5174 },
  build: { target: "es2022", sourcemap: true },
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    // the tests play the real engine (web/public/starforge.wasm): a long game can take seconds on a busy machine
    testTimeout: 30_000,
  },
});
