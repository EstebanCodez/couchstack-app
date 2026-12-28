// Clicks the update button on a real Windows computer, and watches if the app comes back.
// The setup file in dist is today's code with a very old version number, so the newest release is an update for it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { double, finish, here, isRunning, openApp, powershell, program, step, until, wholeScreen, windows } from "./on-windows.mjs";

const newest = process.env.NEWEST.replace("v", "");
const versionNow = () => powershell(`(Get-Item '${path.join(program, "couchstack.exe")}').VersionInfo.ProductVersion`);

await step("installing the old one", async () => {
  await double(path.join(here, "dist", "couchstack-setup.exe"));
  await until("the app", () => isRunning(), 180);
  await wait(8000);
  return `${versionNow()}, windows: ${windows()}`;
});

let app;
await step("the button is there", async () => {
  app = await openApp();
  await app.sees("New update available".toUpperCase(), 60).catch(() => app.sees("New update available", 5));
});

await step("one click, and the app comes back by itself", async () => {
  await app.inPage('document.querySelector("#update").click()');
  const start = Date.now();
  const seen = [];
  let closed = false;
  let back = false;
  while (Date.now() - start < 300_000 && !back) {
    const names = powershell("(Get-Process | Where-Object { $_.Name -like '*couchstack*' } | ForEach-Object { $_.Name + '[' + $_.MainWindowTitle + ']' } | Sort-Object -Unique) -join ' '") || "nothing";
    if (seen.at(-1)?.names !== names) seen.push({ at: Math.round((Date.now() - start) / 1000), names });
    if (!isRunning()) closed = true;
    back = closed && /couchstack\[[^\]]+\]/.test(names);
    await wait(300);
  }
  wholeScreen("after-the-update");
  const story = seen.map(({ at, names }) => `${at}s ${names}`).join(" > ");
  assert.ok(back, `it never came back. ${story}`);
  assert.ok(seen.some(({ names }) => /couchstack-setup\[[^\]]+\]/.test(names)), `nobody can see that it's busy. ${story}`);
  return story;
});

await step("it's the new version", async () => assert.match(versionNow(), new RegExp(`^${newest.replaceAll(".", "\\.")}`)));
await step("what the log says", async () => readFileSync(path.join(process.env.APPDATA, "couchstack", "logs", "couchstack.log"), "utf8").replaceAll("\n", " | ").slice(-2500));
finish();
