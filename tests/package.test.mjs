import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { verifyPackage } from "../scripts/verify-package.mjs";

// Minimal independent fixture tests the verifier itself. The browser suite
// separately exercises the real generated package and Chrome manifest loading.
test("package verifier detects missing and stale planner artifacts", async (t) => {
  for (const defect of [
    "none",
    "main missing",
    "order",
    "late settings",
    "CSS missing",
    "stale bundle",
    "boot missing",
  ]) {
    await t.test(defect, async () => {
      const root = await mkdtemp(join(tmpdir(), "mp-package-check-"));
      const prefix = "modules/move-planner/";
      const manifest = {
        version: "1.0.0",
        icons: { 16: "icons/icon.png" },
        content_scripts: [
          {
            world: "MAIN",
            run_at: "document_start",
            js: [prefix + "diagnostics.js", prefix + "main.js"],
          },
          {
            run_at: "document_start",
            js: ["lib/settings.js", prefix + "settings.js"],
            css: [prefix + "styles.css"],
          },
        ],
      };
      if (defect === "order") manifest.content_scripts[0].js.reverse();
      if (defect === "late settings")
        manifest.content_scripts[1].run_at = "document_idle";
      const metadata = {
        version: "1.0.0",
        buildId: "fixture-build",
        diagnostics: true,
      };
      const files = {
        "manifest.json": JSON.stringify(manifest),
        [prefix + "build-info.json"]: JSON.stringify(metadata),
        [prefix + "main.js"]:
          'console.info("[MovePlanner][BOOT] fixture-build"); // Move-planner module source loaded',
        [prefix + "diagnostics.js"]:
          'console.info("[MovePlanner][BOOT] fixture-build"); // __lichessMovePlannerDebug',
        [prefix + "settings.js"]:
          'console.info("[MovePlanner][BOOT] fixture-build"); // ISOLATED settings content script loaded',
        [prefix + "styles.css"]: "body { --la-planner-css: 1; }",
        "lib/settings.js": "// move_planner",
        "popup/popup.html": '<input data-module="move_planner">',
        "settings/settings.html": '<input data-module="move_planner">',
        "icons/icon.png": "fixture icon",
      };
      if (defect === "main missing") delete files[prefix + "main.js"];
      if (defect === "CSS missing") delete files[prefix + "styles.css"];
      if (defect === "stale bundle")
        files[prefix + "main.js"] = files[prefix + "main.js"].replace(
          "fixture-build",
          "old-build",
        );
      if (defect === "boot missing")
        files[prefix + "main.js"] = files[prefix + "main.js"].replace(
          "[MovePlanner][BOOT]",
          "no boot",
        );
      try {
        for (const [path, body] of Object.entries(files)) {
          await mkdir(dirname(join(root, path)), { recursive: true });
          await writeFile(join(root, path), body);
        }
        if (defect === "none")
          assert.equal((await verifyPackage(root)).bootBanners, 3);
        else await assert.rejects(verifyPackage(root));
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
  }
});
