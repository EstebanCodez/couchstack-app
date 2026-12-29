// Does the app update itself? This installs an old one on a real Windows computer, closes its window, and touches nothing.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { double, finish, here, isRunning, powershell, program, step, until, wholeScreen } from "./on-windows.mjs";

const newest = process.env.NEWEST.replace("v", "");
const versionNow = () => powershell(`(Get-Item '${path.join(program, "couchstack.exe")}').VersionInfo.ProductVersion`);
const ours = () => powershell("(Get-Process | Where-Object { $_.Name -like '*couchstack*' } | ForEach-Object { $_.Name + '[' + $_.MainWindowTitle + ']' } | Sort-Object -Unique) -join ' '") || "nothing";
const hasWindow = (names) => /couchstack\[[^\]]+\]/.test(names);
const isNew = () => versionNow()?.startsWith(newest);

await step("installing the old one", async () => {
  await double(path.join(here, "dist", "couchstack-setup.exe"));
  await until("the window", () => hasWindow(ours()), 180);
  await wait(5000);
  return `${versionNow()}, ${ours()}`;
});

await step("closing the window, like you do with the X", async () => {
  powershell("Get-Process couchstack | Where-Object MainWindowTitle | ForEach-Object { $_.CloseMainWindow() }");
  await until("the window is gone", () => !hasWindow(ours()), 20);
  assert.ok(isRunning(), "the app stopped");
  return ours();
});

await step("nobody does anything, and it updates itself", async () => {
  const start = Date.now();
  const seen = [];
  while (Date.now() - start < 16 * 60_000 && !(isNew() && isRunning())) {
    const names = ours();
    if (seen.at(-1)?.names !== names) seen.push({ at: Math.round((Date.now() - start) / 1000), names });
    await wait(500);
  }
  const story = seen.map(({ at, names }) => `${at}s ${names}`).join(" > ");
  assert.ok(isNew() && isRunning(), `it's still ${versionNow()}. ${story}`);
  assert.ok(Date.now() - start > 9 * 60_000, `too soon, somebody could still be there. ${story}`);
  assert.ok(!/setup\[[^\]]+\]/.test(story), `a window of the installer popped up. ${story}`);
  return `${versionNow()}. ${story}`;
});

await step("and it's back next to the clock, without a window", async () => {
  await wait(15_000);
  wholeScreen("after-the-update");
  const names = ours();
  assert.ok(isRunning(), "it isn't running");
  if (newest.localeCompare("0.9.0", "en", { numeric: true }) < 0) return `not tested yet, because ${newest} can't do that. ${names}`;
  assert.ok(!hasWindow(names), names);
  return names;
});

await step("what the log says", async () => readFileSync(path.join(process.env.APPDATA, "couchstack", "logs", "couchstack.log"), "utf8").replaceAll("\n", " | ").slice(-2500));
finish();
