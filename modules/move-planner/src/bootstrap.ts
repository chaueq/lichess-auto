import type { Round } from "./adapter";
import { log, change, patch, reportError } from "./log";
let watchedSite: any;
let wrappedAssets: any;
let captureCount = 0;
let assetAssignments = 0;
let assetSetter: ((value: any) => void) | undefined;
type LoaderHook = (...args: any[]) => any;
let pageHook: LoaderHook | undefined;
let esmHook: LoaderHook | undefined;
export function bootstrapReport() {
  const site = (window as any).site;
  return {
    sitePresent: !!site,
    siteReferenceStillCurrent: site === watchedSite,
    assetPresent: !!site?.asset,
    pageLoaderAvailable: typeof site?.asset?.loadEsmPage === "function",
    esmLoaderAvailable: typeof site?.asset?.loadEsm === "function",
    assetAssignmentHookInstalled:
      !!assetSetter &&
      Object.getOwnPropertyDescriptor(site ?? {}, "asset")?.set === assetSetter,
    assetAssignments,
    pageLoaderHookInstalled:
      !!pageHook && site?.asset?.loadEsmPage === pageHook,
    esmLoaderHookInstalled: !!esmHook && site?.asset?.loadEsm === esmHook,
    captureCount,
    initDataPresent: !!document.getElementById("page-init-data"),
  };
}
/** Observe the return from normal round initialization. Never initialize twice. */
export function captureRound(onRound: (ctrl: Round) => void) {
  const win = window as any;
  const siteAlreadyPresent = !!win.site;
  const site = win.site ?? (win.site = {});
  watchedSite = site;
  captureCount = assetAssignments = 0;
  assetSetter = pageHook = esmHook = undefined;
  wrappedAssets = undefined;
  const cache = new WeakMap<
    object,
    { value: any; pageHook?: LoaderHook; esmHook?: LoaderHook }
  >();
  log("INFO", "BOOT", "Round loader hook installation requested", {
    siteAlreadyPresent,
    assetAlreadyPresent: !!site.asset,
    readyState: document.readyState,
    privateProperties: [
      "window.site",
      "site.asset.loadEsmPage",
      "site.asset.loadEsm",
    ],
  });
  const captured = (ctrl: Round, method: string) => {
    captureCount++;
    patch({ bootstrap: bootstrapReport() });
    log(ctrl ? "INFO" : "ERROR", "CHESSGROUND", "Round initializer returned", {
      method,
      returnedController: !!ctrl,
      chessgroundReference: !!ctrl?.chessground,
      captureCount,
    });
    if (!ctrl)
      reportError(
        "CHESSGROUND",
        "capture round return value",
        new Error("Round initializer returned no controller"),
        { method },
      );
    // Diagnostics/integration failures must not make the site's initializer fail.
    try {
      onRound(ctrl);
    } catch (error) {
      reportError("BOOT", "captured-controller callback", error, { method });
    }
  };
  const wrap = (assets: any) => {
    pageHook = esmHook = undefined;
    wrappedAssets = undefined;
    if (
      !assets ||
      (typeof assets !== "object" && typeof assets !== "function")
    ) {
      log("DEBUG", "BOOT", "Asset namespace not yet available", {
        type: typeof assets,
      });
      return assets;
    }
    const cached = cache.get(assets);
    if (cached) {
      pageHook = cached.pageHook;
      esmHook = cached.esmHook;
      return (wrappedAssets = cached.value);
    }
    const pageSupported =
      typeof assets.loadEsmPage === "function" &&
      typeof assets.url === "function" &&
      typeof assets.jsModule === "function";
    const esmSupported = typeof assets.loadEsm === "function";
    log("INFO", "BOOT", "Asset-loader capabilities inspected", {
      loadEsmPage: typeof assets.loadEsmPage,
      loadEsm: typeof assets.loadEsm,
      url: typeof assets.url,
      jsModule: typeof assets.jsModule,
      phase: pageSupported
        ? "full"
        : esmSupported
          ? "provisional"
          : "unavailable",
      pageSupported,
      esmSupported,
      strategy:
        "Keep watching site.asset replacements; install available hooks independently",
    });
    if (!pageSupported && !esmSupported) return assets;
    // ESM namespace exports can be immutable; never modify the supplied object.
    wrappedAssets = { ...assets };
    if (pageSupported) {
      pageHook = async function (
        this: unknown,
        name: string,
        ...args: unknown[]
      ) {
        log("DEBUG", "BOOT", "Page module loader called", {
          name,
          intercepted: name === "round",
        });
        if (name !== "round")
          return assets.loadEsmPage.apply(this, [name, ...args]);
        try {
          const data = document.getElementById("page-init-data");
          log("INFO", "BOOT", "Round page initialization requested", {
            initDataPresent: !!data,
            readyState: document.readyState,
          });
          const opts = data && JSON.parse(data.innerHTML);
          log("DEBUG", "BOOT", "Round initialization data decoded", {
            gameId: opts?.data?.game?.id,
            variant: opts?.data?.game?.variant?.key,
            playerColor: opts?.data?.player?.color,
            spectator: opts?.data?.player?.spectator,
            stepCount: opts?.data?.steps?.length,
          });
          const moduleUrl = new URL(
            assets.url(assets.jsModule(name)),
            document.baseURI,
          ).href;
          log("INFO", "BOOT", "Importing normal Lichess round module", {
            moduleUrl,
          });
          const promise = import(/* @vite-ignore */ moduleUrl);
          data?.remove();
          const module = await promise;
          log("INFO", "BOOT", "Round module import resolved", {
            initModule: typeof module.initModule,
            defaultInitializer: typeof module.default,
          });
          const ctrl = await (module.initModule ?? module.default)(opts);
          captured(ctrl, "loadEsmPage");
        } catch (error) {
          reportError("BOOT", "round page import/initialization", error, {
            name,
            bootstrap: bootstrapReport(),
          });
          throw error;
        }
      };
      wrappedAssets.loadEsmPage = pageHook;
    }
    if (esmSupported) {
      esmHook = function (this: unknown, name: string, ...args: unknown[]) {
        if (name !== "round")
          return assets.loadEsm.apply(this, [name, ...args]);
        return captureEsm(this, name, args);
      };
      wrappedAssets.loadEsm = esmHook;
    }
    async function captureEsm(
      receiver: unknown,
      name: string,
      args: unknown[],
    ) {
      if (name === "round")
        log("INFO", "BOOT", "Round ESM initialization requested", {
          method: "loadEsm",
        });
      try {
        const result = await assets.loadEsm.apply(receiver, [name, ...args]);
        if (name === "round") captured(result, "loadEsm");
        return result;
      } catch (error) {
        if (name === "round")
          reportError("BOOT", "round ESM initialization", error);
        throw error;
      }
    }
    const record = { value: wrappedAssets, pageHook, esmHook };
    cache.set(assets, record);
    cache.set(wrappedAssets, record);
    log("INFO", "BOOT", "Round loader wrappers prepared", {
      strategy: "capture normal initializer return; no second initialization",
    });
    return wrappedAssets;
  };
  const descriptor = Object.getOwnPropertyDescriptor(site, "asset");
  if (
    descriptor &&
    (!descriptor.configurable || descriptor.get || descriptor.set)
  ) {
    reportError(
      "BOOT",
      "install persistent asset assignment hook",
      new Error("site.asset has a protected or externally owned accessor"),
      {
        configurable: descriptor.configurable,
        accessor: !!(descriptor.get || descriptor.set),
      },
    );
    return;
  }
  // manifest.js assigns a provisional loader. site.js later assigns its full
  // asset namespace. Keep the setter for BOTH assignments: replacing it with a
  // data property on the first assignment loses the actual game-page loader.
  let current = descriptor?.value;
  assetSetter = (value: any) => {
    assetAssignments++;
    log("INFO", "BOOT", "site.asset assignment observed", { assetAssignments });
    try {
      current = wrap(value);
    } catch (error) {
      current = value;
      pageHook = esmHook = undefined;
      reportError("BOOT", "wrap assigned asset namespace", error, {
        assetAssignments,
      });
    }
    change(
      "loader-hook",
      "INFO",
      "BOOT",
      "Round loader hook state updated",
      bootstrapReport(),
    );
  };
  Object.defineProperty(site, "asset", {
    configurable: true,
    enumerable: descriptor?.enumerable ?? true,
    get: () => current,
    set: assetSetter,
  });
  if (current !== undefined) assetSetter(current);
  patch({ bootstrap: bootstrapReport() });
  log("INFO", "BOOT", "Round capture armed", bootstrapReport());
}
