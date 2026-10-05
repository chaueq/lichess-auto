import { build } from "esbuild";
import { copyFile, readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
const manifest = JSON.parse(await readFile("manifest.json", "utf8"));
const files = (await readdir("modules/move-planner/src"))
  .filter((name) => name.endsWith(".ts"))
  .sort();
const hash = createHash("sha256");
for (const file of files)
  hash.update(file).update(await readFile(`modules/move-planner/src/${file}`));
for (const file of [
  "manifest.json",
  "lib/settings.js",
  "scripts/build.mjs",
  "modules/move-planner/styles.css",
])
  hash.update(await readFile(file));
const metadata = {
  version: manifest.version,
  buildId: `${manifest.version}+diag.${hash.digest("hex").slice(0, 12)}`,
  builtAt: new Date().toISOString(),
  mode: "unpacked-diagnostic",
  diagnostics: true,
};
await build({
  entryPoints: {
    main: "modules/move-planner/src/main.ts",
    diagnostics: "modules/move-planner/src/diagnostics-entry.ts",
    settings: "modules/move-planner/src/settings-entry.ts",
  },
  bundle: true,
  format: "iife",
  target: "chrome111",
  outdir: "modules/move-planner",
  legalComments: "eof",
  define: { __MP_BUILD__: JSON.stringify(metadata) },
  // Intentionally retain logs in this unpacked diagnostic build. This statement
  // executes before any bundled imports/initializers, including logger startup.
  banner: {
    js: `console.info("[MovePlanner][BOOT] Content script bundle executing", ${JSON.stringify(metadata)});`,
  },
});
await writeFile(
  "modules/move-planner/build-info.json",
  JSON.stringify(metadata, null, 2) + "\n",
);
await copyFile(
  "node_modules/chess.js/LICENSE",
  "modules/move-planner/CHESS-LICENSE",
);
console.log(`Move Planner diagnostic build: ${metadata.buildId}`);
