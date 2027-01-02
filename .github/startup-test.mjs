// Is Couchstack back after a restart of your PC? And does it clean up when you remove it? On a real Windows computer.
// Windows keeps a list of what starts with your PC. This reads that list, and runs what's on it, the way Windows does.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { double, finish, here, isRunning, openApp, powershell, program, step, until } from "./on-windows.mjs";

const { build } = JSON.parse(readFileSync(path.join(here, "package.json"), "utf8"));
const settings = path.join(process.env.APPDATA, "couchstack");
const list = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const offList = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run"; // what you switched off in Task Manager
const onList = () => powershell(`(Get-ItemProperty '${list}' -ErrorAction SilentlyContinue).'${build.appId}'`);
const isOff = () => powershell(`(Get-ItemProperty '${offList}' -ErrorAction SilentlyContinue).'${build.appId}' -join ' '`);
const hasWindow = () => powershell("(Get-Process couchstack -ErrorAction SilentlyContinue | Where-Object MainWindowTitle).MainWindowTitle");
const close = async () => {
  powershell("Stop-Process -Name couchstack -Force -ErrorAction SilentlyContinue");
  await until("closing it", () => !isRunning());
};
const install = async () => {
  await double(path.join(here, "dist", "couchstack-setup.exe"));
  await until("the app", () => existsSync(path.join(program, "couchstack.exe")) && isRunning(), 180);
};

await step("you had Couchstack already, with Radarr in it: it puts itself on the list", async () => {
  mkdirSync(settings, { recursive: true });
  writeFileSync(path.join(settings, "apps.json"), JSON.stringify([{ name: "Radarr", type: "radarr", address: "http://127.0.0.1:7878", key: "RADARR_API_KEY" }]));
  await install();
  const command = await until("a line on the list", onList);
  assert.match(command, /couchstack\.exe"? "?--quietly/);
  return command;
});

await step("Windows starts it: it's there, without a window", async () => {
  await close();
  powershell(`Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = '${onList()}' }`);
  await until("the app", () => isRunning());
  await wait(15_000);
  assert.ok(isRunning(), "it stopped again");
  assert.equal(hasWindow(), "");
});

let app;
const box = () => app.inPage('document.querySelector("#startup input").checked');
const openAbout = async () => {
  app = await openApp();
  await app.goTo(`${app.home}/about.html`);
  await app.sees("Start with Windows");
  await wait(1000);
};
const click = async () => {
  await app.inPage('document.querySelector("#startup input").click()');
  await wait(1500);
};

await step("the checkbox on About switches it off and on", async () => {
  await openAbout();
  await app.picture("about");
  assert.equal(await box(), true);
  await click();
  assert.deepEqual([await box(), onList()], [false, ""]);
  await openAbout();
  assert.deepEqual([await box(), onList()], [false, ""], "it came back by itself");
  await click();
  assert.equal(await box(), true);
  assert.ok(onList());
});

await step("a newer one on top of it: it stays on the list", async () => {
  await close();
  await install();
  await wait(5000);
  assert.ok(onList(), "it's off the list");
});

await step("you switched it off in Task Manager: then it stays off, also the first time", async () => {
  await close();
  rmSync(path.join(settings, "first.json"), { force: true });
  powershell(`New-Item '${offList}' -Force | Out-Null; Set-ItemProperty '${offList}' '${build.appId}' ([byte[]](3,0,0,0,0,0,0,0,0,0,0,0)) -Type Binary`);
  await openAbout();
  assert.equal(await box(), false);
  assert.match(isOff(), /^3 /);
  await click(); // and here you can switch it on again
  assert.equal(await box(), true);
  assert.doesNotMatch(isOff(), /^3 /);
});

await step("you remove Couchstack: nothing stays on the list, and your settings do", async () => {
  await close();
  await double(path.join(program, "Uninstall couchstack.exe"), ["/S"]);
  await until("it's gone", () => !existsSync(path.join(program, "couchstack.exe")), 90);
  await wait(5000);
  assert.deepEqual([onList(), isOff()], ["", ""]);
  assert.ok(existsSync(path.join(settings, "apps.json")));
});
finish();
