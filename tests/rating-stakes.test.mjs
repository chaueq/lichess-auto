import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { JSDOM } from "jsdom";

test("rating stakes accepts current and legacy game URLs and respects disabled settings", async () => {
  const context = vm.createContext({
    window: { location: { href: "" } },
    chrome: { storage: { local: { get: async () => ({}) } } },
    console,
  });
  for (const file of ["lib/settings.js", "lib/modules.js"])
    vm.runInContext(readFileSync(file, "utf8"), context);
  for (const prefix of ["/", "/game/"])
    for (const id of ["abcdefgh", "abcdefgh1234"])
      for (const suffix of ["", "/", "/white", "/black/"]) {
        context.window.location.href =
          "https://lichess.org" + prefix + id + suffix;
        assert.equal(
          await vm.runInContext('isModuleApplicable("rating_stakes")', context),
          true,
          context.window.location.href,
        );
      }
  for (const path of [
    "/@/chaueq",
    "/analysis",
    "/game/",
    "/game/abc",
    "/game/abcdefgh12345",
    "/game/abcdefgh/analysis",
    "/account/preferences",
  ]) {
    context.window.location.href = "https://lichess.org" + path;
    assert.equal(
      await vm.runInContext('isModuleApplicable("rating_stakes")', context),
      false,
      path,
    );
  }
  context.window.location.href = "https://lichessXorg/abcdefgh";
  assert.equal(
    await vm.runInContext('isModuleApplicable("rating_stakes")', context),
    false,
  );
  context.chrome.storage.local.get = async () => ({
    settings: { modules: { rating_stakes: { enabled: false } } },
  });
  assert.equal(
    await vm.runInContext('isModuleEnabled("rating_stakes")', context),
    false,
  );
});

test("rating stakes skips pages without game metadata or both registered players", async () => {
  for (const markup of [
    "",
    '<div class="setup"><span>Blitz</span></div>',
    '<div class="player white"><a class="user-link" href="/@/White">White</a></div><div class="player black"><a class="user-link" href="/@/Black">Black</a></div>',
  ]) {
    const dom = new JSDOM(markup, {
      url: "https://lichess.org/game/abcdefgh1234",
    });
    try {
      const context = vm.createContext({
        document: dom.window.document,
        isModuleEnabled: async () => true,
        isModuleApplicable: async () => true,
        fetchLichessPerf: () =>
          assert.fail(
            "No rating request without game metadata and two registered players",
          ),
      });
      await vm.runInContext(
        readFileSync("modules/rating-stakes/main.js", "utf8"),
        context,
      );
    } finally {
      dom.window.close();
    }
  }
});
