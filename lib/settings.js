// Use one storage shape across content scripts, popup, and options. Old popup
// releases used `prefs`; retain those values until the next explicit save.
async function readPreferences(report = () => {}) {
  report("storage read requested", { keys: ["settings", "prefs"] });
  const result = await chrome.storage.local.get(["settings", "prefs"]);
  report("storage loaded", {
    rawMovePlannerSetting:
      result.settings?.modules?.move_planner === undefined
        ? undefined
        : { enabled: result.settings?.modules?.move_planner?.enabled },
    legacyMovePlannerSetting:
      result.prefs?.modules?.move_planner === undefined
        ? undefined
        : { enabled: result.prefs?.modules?.move_planner?.enabled },
    settingsType: typeof result.settings,
    prefsType: typeof result.prefs,
    malformed:
      [result.settings, result.prefs].some(
        (value) =>
          value !== undefined &&
          (!value || typeof value !== "object" || Array.isArray(value)),
      ) ||
      [
        result.settings?.modules?.move_planner,
        result.prefs?.modules?.move_planner,
      ].some(
        (value) =>
          value !== undefined &&
          (!value ||
            typeof value !== "object" ||
            typeof value.enabled !== "boolean"),
      ),
  });
  const legacy =
    result.prefs && typeof result.prefs === "object" ? result.prefs : {};
  const current =
    result.settings && typeof result.settings === "object"
      ? result.settings
      : {};
  return {
    ...legacy,
    ...current,
    modules: { ...legacy.modules, ...current.modules },
  };
}

async function getSettings(report = () => {}) {
  const defaults = getDefaultSettings();
  try {
    const stored = await readPreferences(report);
    report("move-planner value resolution", {
      rawEnabled: stored.modules?.move_planner?.enabled,
      defaultEnabled: defaults.modules.move_planner.enabled,
    });
    for (const [name, config] of Object.entries(defaults.modules)) {
      const enabled = stored.modules?.[name]?.enabled;
      if (typeof enabled === "boolean") config.enabled = enabled;
    }
    const waitForFirstMove = stored.modules?.move_planner?.waitForFirstMove;
    if (typeof waitForFirstMove === "boolean")
      defaults.modules.move_planner.waitForFirstMove = waitForFirstMove;
  } catch (error) {
    report("error", { error });
    console.warn(
      "[lichess-auto] Unable to read settings; modules disabled.",
      error,
    );
    for (const config of Object.values(defaults.modules))
      config.enabled = false;
  }
  report("resolved move-planner settings", {
    enabled: defaults.modules.move_planner.enabled,
    waitForFirstMove: defaults.modules.move_planner.waitForFirstMove,
  });
  return defaults;
}

function getDefaultSettings() {
  return {
    modules: {
      move_planner: {
        enabled: true,
        waitForFirstMove: true,
        url_match:
          /^https:\/\/lichess\.org\/(?!analysis\/?$)(?:game\/)?[a-zA-Z0-9]{8}(?:[a-zA-Z0-9]{4})?(?:\/(?:white|black))?\/?$/,
      },
      claim_victory: {
        enabled: true,
        url_match: /^https:\/\/lichess.org\//,
      },
      computer_analysis: {
        enabled: true,
        url_match: /^https:\/\/lichess.org\/[a-zA-Z0-9]+\/(white|black)/,
      },
      rating_stakes: {
        enabled: true,
        url_match:
          /^https:\/\/lichess\.org\/(?!analysis\/?$)(?:game\/)?[a-zA-Z0-9]{8}(?:[a-zA-Z0-9]{4})?(?:\/(?:white|black))?\/?$/,
      },
    },
  };
}
