import { verifyPackage } from "./verify-package.mjs";
import { cp, mkdir, rm, readFile } from "node:fs/promises";
const dest = "dist/lichess-auto";
await rm(dest, { recursive: true, force: true });
await mkdir(dest, { recursive: true });
for (const name of [
  "manifest.json",
  "icons",
  "lib",
  "modules",
  "popup",
  "settings",
])
  await cp(name, `${dest}/${name}`, {
    recursive: true,
    filter: (p) => !p.includes("/src"),
  });
const manifest = JSON.parse(await readFile(`${dest}/manifest.json`, "utf8"));
for (const entry of manifest.content_scripts)
  for (const path of [...(entry.js ?? []), ...(entry.css ?? [])])
    await readFile(`${dest}/${path}`);
console.log("Packaged module verification:", await verifyPackage(dest));
console.log(`Unpacked Chrome extension: ${dest}`);
