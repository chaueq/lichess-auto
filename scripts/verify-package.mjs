import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
export async function verifyPackage(root = "dist/lichess-auto") {
  const read = (path) => readFile(join(root, path), "utf8");
  const manifest = JSON.parse(await read("manifest.json"));
  const main = manifest.content_scripts.find((entry) => entry.world === "MAIN");
  assert.equal(
    main?.run_at,
    "document_start",
    "MAIN must run at document_start",
  );
  assert.deepEqual(
    main?.js,
    ["modules/move-planner/diagnostics.js", "modules/move-planner/main.js"],
    "diagnostics must precede planner",
  );
  const settings = manifest.content_scripts.find((entry) =>
    entry.js.includes("modules/move-planner/settings.js"),
  );
  assert.equal(
    settings?.run_at,
    "document_start",
    "Isolated settings must run at document_start",
  );
  assert.ok(
    settings.js.indexOf("lib/settings.js") <
      settings.js.indexOf("modules/move-planner/settings.js"),
  );
  assert.ok(
    manifest.content_scripts.some((entry) =>
      entry.css?.includes("modules/move-planner/styles.css"),
    ),
  );
  for (const entry of manifest.content_scripts)
    for (const path of [...(entry.js ?? []), ...(entry.css ?? [])])
      assert.ok(
        (await stat(join(root, path))).size > 0,
        `${path} missing/empty`,
      );
  const metadata = JSON.parse(
    await read("modules/move-planner/build-info.json"),
  );
  assert.equal(metadata.version, manifest.version);
  assert.equal(metadata.diagnostics, true);
  for (const path of ["main.js", "diagnostics.js", "settings.js"]) {
    const source = await read(`modules/move-planner/${path}`);
    assert.ok(
      !source.startsWith('console.info("[MovePlanner][BOOT]'),
      `${path}: unconditional console BOOT banner remains`,
    );
    assert.ok(
      source.includes(metadata.buildId),
      `${path}: stale build identifier`,
    );
  }
  assert.match(
    await read("modules/move-planner/diagnostics.js"),
    /__lichessMovePlannerDebug/,
  );
  assert.match(
    await read("modules/move-planner/main.js"),
    /Move-planner module source loaded/,
  );
  assert.match(
    await read("modules/move-planner/settings.js"),
    /ISOLATED settings content script loaded/,
  );
  assert.match(
    await read("modules/move-planner/styles.css"),
    /--la-planner-css/,
  );
  assert.match(await read("lib/settings.js"), /move_planner/);
  for (const page of ["popup/popup.html", "settings/settings.html"])
    assert.match(await read(page), /data-module="move_planner"/);
  for (const icon of Object.values(manifest.icons))
    await stat(join(root, icon));
  return {
    buildId: metadata.buildId,
    diagnostics: true,
    mainWorld: true,
    isolatedWorld: true,
    bootBanners: 0,
    css: true,
    settings: true,
    icons: true,
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(await verifyPackage(process.argv[2]));
