import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readdir, readFile, writeFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { text } from "node:stream/consumers";
import { setTimeout as wait } from "node:timers/promises";
import { inspect } from "node:util";
import { startAll } from "../fakes/all.js";
import { emptyPC } from "../fakes/empty.js";
import { Problem } from "../server/apps.js";
import { makeFresh } from "../server/fresh.js";
import { links, whatsWrong } from "../server/links.js";
import { openSettings } from "../server/settings.js";
import { until } from "../server/wait.js";

const you = { name: "sam", password: "correcthorse" };

// An empty PC, or one where only these are missing. press does what you do: fill in the page, press the button, and wait.
// It gives back what went wrong, one line for each step. So an empty list means that everything worked.
async function startEmpty(t, missing) {
  const all = await startAll(t, { fresh: true });
  emptyPC(all.world, missing);
  // wait.js asks again every second. In here it does that a lot sooner.
  const { setTimeout } = globalThis;
  t.mock.method(globalThis, "setTimeout", (work, time, ...rest) => setTimeout(work, [1000, 3000, 60_000].includes(time) ? 5 : time, ...rest));

  const look = async () => (await all.ask("/api/fresh")).answer;
  const begin = (more) => all.ask("/api/fresh", { ...you, drive: "D:", ...more });
  async function finish(peek = () => {}) {
    let now = await look();
    const start = performance.now(); // some tests here change what Date says
    while (now.busy) {
      assert.ok(performance.now() - start < 60_000, `it stays busy forever: ${JSON.stringify(now.steps)}`); // a second is normal. A slow disk needs ten
      peek(now);
      await wait(5);
      now = await look();
    }
    return now.steps.filter((step) => step.state !== "done" && !isWaiting(step)).map((step) => `${step.name}: ${step.words}`);
  }
  async function press(more) {
    assert.equal((await begin(more)).number, 200);
    return finish();
  }
  return { ...all, look, begin, finish, press };
}

// It couldn't start, because of something above it.
const isWaiting = ({ state }) => state === "waiting";
const scanner = "Your virus scanner can block an app too. You can see that in Windows Security, under Protection history. ";
// What it says about a password that isn't the right one, after a first time that didn't get to the end.
const notThatOne = "It has another password. If you used a different one the first time, try again with that one. ";

// Some things may take minutes, and here that's too long. So in these tests a minute is over before you know it.
function rush(t) {
  const { now } = Date;
  const began = now();
  t.mock.method(Date, "now", () => began + (now() - began) * 1000);
}

// Everything the five apps and this PC know, as it is right now.
const photo = ({ setup, network, onDisk }) => structuredClone({ setup, network, onDisk });

test("an empty PC and one button: five apps that know each other", async (t) => {
  const { ask, look, press, folder, world } = await startEmpty(t);
  const { can, drives, missing, busy, steps } = await look();
  assert.deepEqual({ can, busy, steps }, { can: true, busy: false, steps: [] });
  assert.deepEqual(drives.map((one) => one.name), ["C:", "D:"]);
  assert.deepEqual(missing, ["Radarr", "Sonarr", "Prowlarr", "qBittorrent", "Jellyfin"]);

  assert.deepEqual(await press(), []);
  const after = await look();
  assert.deepEqual([after.missing, after.prowlarr], [[], world.addresses.prowlarr]); // the page has a link to that one
  if (after.first) assert.deepEqual([after.first, after.halfway], ["rest", false]); // now it's your VPN's turn.

  // What it wrote down is enough to get into all five, also after a restart.
  const { apps, getSecret } = await openSettings(folder);
  const stack = Object.fromEntries(apps.map((app) => [app.type, { ...app, key: getSecret(app.key) }]));
  for (const link of links) assert.equal(await whatsWrong(stack, link), null, `${link.from} to ${link.to}`);

  // The check-up finds three things, and those are up to you.
  const { answer } = await ask("/api/checkup", {});
  assert.deepEqual(answer.filter((one) => one.status !== "ok").map((one) => one.id), ["vpn", "awake", "sites"]);
  assert.ok(answer.length >= 22); // more, if you made a check of your own
});

test("your name and password work everywhere, and everything is on the drive you picked", async (t) => {
  const { press, world } = await startEmpty(t);
  await press();
  for (const [name, app] of Object.entries(world.setup)) assert.deepEqual(app.who, you, name);
  const { radarr, sonarr, prowlarr, jellyfin } = world.setup;
  for (const app of [radarr, sonarr, prowlarr]) assert.equal(app.host.launchBrowser, false); // or they open in your browser all the time
  const [downloads, movies, tv] = ["D:\\data\\downloads", "D:\\data\\media\\movies", "D:\\data\\media\\tv"];
  assert.deepEqual(world.onDisk, [downloads, movies, tv]);
  assert.equal(world.network.save_path, downloads);
  assert.deepEqual([radarr.folders, sonarr.folders, jellyfin.folders], [[movies], [tv], [movies, tv]]);
});

test("before Windows gets Radarr, Sonarr and Prowlarr, they have to know that only this PC may come in", async (t) => {
  const { pc, press, world } = await startEmpty(t);
  // And qBittorrent may not download anything yet, because you could open it while the others are still on their way.
  const install = pc.install;
  let card;
  t.mock.method(pc, "install", (types) => {
    card = world.network.current_network_interface;
    return install(types);
  });
  await press();
  assert.equal(card, "not-picked-yet");
  const { radarr, sonarr, prowlarr } = world.setup;
  assert.deepEqual([radarr, sonarr, prowlarr].map((app) => app.host.bindAddress), Array(3).fill("127.0.0.1"));
});

test("you press it again, with another password: nothing changes, and nothing is there twice", async (t) => {
  const { pc, press, world, folder } = await startEmpty(t);
  await press({ name: "Sam" }); // Radarr, Sonarr and Prowlarr make that sam
  world.setup.radarr.sizes[0].maxSize = 100; // you like big files after all
  const { mock } = t.mock.method(pc, "install");
  const before = photo(world);
  const read = async () => Promise.all((await readdir(folder)).map((name) => readFile(path.join(folder, name), "utf8")));
  const written = await read();
  assert.deepEqual(await press({ name: "Sam", password: "something else" }), []);
  assert.deepEqual(photo(world), before);
  assert.deepEqual(await read(), written);
  assert.equal(mock.callCount(), 0); // so Windows doesn't ask you anything either
});

// The app does this one thing for us, and then your PC restarts. So nobody ever hears that it worked.
function stopAfter(t, question) {
  const { fetch } = globalThis;
  const { promise, resolve } = Promise.withResolvers();
  const { mock } = t.mock.method(globalThis, "fetch", async (address, options) => {
    const answer = await fetch(address, options);
    if (`${options?.method} ${new URL(address).pathname}` !== question) return answer;
    mock.restore();
    resolve();
    return new Promise(() => {}); // the middleman waits here forever
  });
  return promise;
}

test("your PC restarts halfway, five times: press again, and it does what's left", { timeout: 20_000 }, async (t) => {
  const { ask, begin, press, restart, world } = await startEmpty(t);
  const last = ["POST /api/v2/app/rotateAPIKey", "PUT /api/v3/config/host", "POST /Startup/User", "POST /Auth/Keys", "POST /api/v3/downloadclient"];
  for (const question of last) {
    const stopped = stopAfter(t, question);
    await begin();
    await stopped;
    await restart();
    await ask("/api/find", {}); // Couchstack opens on Apps, and that one saves what it finds
    assert.equal(world.network.save_path, "D:\\data\\downloads"); // from its first second on, and never somewhere on C:
  }
  assert.deepEqual(await press(), []);
  const { radarr, sonarr, prowlarr, qbittorrent, jellyfin } = world.setup;
  const lists = [radarr.folders, sonarr.folders, radarr.links, sonarr.links, prowlarr.links, jellyfin.folders, jellyfin.keys];
  assert.deepEqual(lists.map((list) => list.length), [1, 1, 2, 2, 2, 2, 1]);
  assert.equal(qbittorrent.keys, 1);
  assert.equal(sonarr.isOld, false); // it's still ours, so it got its newest version
  assert.deepEqual([radarr, sonarr].map(({ sizes }) => sizes[1].maxSize), [42, 42]); // and both got their limits
  assert.equal(sonarr.names.seriesFolderFormat, "{Series TitleYear}");
});

test("Prowlarr is too busy the first time the check-up asks: it gets both of its links anyway", async (t) => {
  const { press, world } = await startEmpty(t);
  const { fetch } = globalThis;
  let isBusy = true;
  t.mock.method(globalThis, "fetch", async (address, options) => {
    if (!isBusy || !address.endsWith("/api/v1/applications")) return fetch(address, options);
    isBusy = false;
    return new Response("", { status: 503 }); // that means: not now
  });
  assert.deepEqual(await press(), []);
  assert.equal(world.setup.prowlarr.links.length, 2);
});

test("a new Jellyfin answers before it's ready, and then its door is shut for a moment: it gets the time it needs", async (t) => {
  const { press } = await startEmpty(t);
  const { fetch } = globalThis;
  const first = [503, 503, null, 503]; // 503 means: not now. And null is when nobody's there
  t.mock.method(globalThis, "fetch", async (address, options) => {
    if (!first.length || !address.endsWith("/Startup/Configuration")) return fetch(address, options);
    const status = first.shift();
    if (!status) throw new TypeError("fetch failed");
    return new Response("", { status });
  });
  assert.deepEqual(await press(), []);
});

// A real Radarr did this once, in its first minutes on Windows 11. It gave an odd answer, and then it was gone.
test("Radarr stops while it gets its settings: it's started again, and gets them after all", async (t) => {
  for (const times of [1, 2]) { // the second time it still answers for a moment
    const { press, world } = await startEmpty(t);
    const { fetch } = globalThis;
    let left = times;
    const { mock } = t.mock.method(globalThis, "fetch", async (address, options) => {
      if (!left || options?.method !== "PUT" || !address.startsWith(world.addresses.radarr)) return fetch(address, options);
      if (!--left) world.moods.radarr = "closed";
      return new Response('{ "message": "Exception has been thrown by the target of an invocation." }', { status: 500 });
    });
    assert.deepEqual(await press(), []);
    assert.deepEqual(world.setup.radarr.who, you);
    mock.restore();
  }
});

test("Radarr stopped, and nobody started it again: press the button once more, and it does that", async (t) => {
  const { press, restart, world } = await startEmpty(t);
  await press();
  await restart();
  world.moods.radarr = "closed";
  assert.deepEqual(await press(), []);
});

test("your PC restarted, and Jellyfin is still starting: the button waits for it", async (t) => {
  const { press } = await startEmpty(t);
  await press();
  const { fetch } = globalThis;
  const first = [503, null, 503]; // not now, then nobody's there for a moment, and then not now again
  t.mock.method(globalThis, "fetch", async (address, options) => {
    if (!first.length || !address.endsWith("/Library/VirtualFolders")) return fetch(address, options);
    const status = first.shift();
    if (!status) throw new TypeError("fetch failed");
    return new Response("", { status });
  });
  assert.deepEqual(await press(), []);
});

test("Jellyfin stopped, and Windows only starts that one with the PC: it says that a restart helps", async (t) => {
  const { press, world } = await startEmpty(t);
  await press();
  rush(t);
  world.moods.jellyfin = "closed";
  // Its links don't work either, but that's not a problem of their own.
  assert.deepEqual(await press(), ["Set up Jellyfin: It isn't running. Open it, or restart the PC it's on. Then try again."]);
});

test("Radarr keeps stopping: it says so, and goes on with the others", async (t) => {
  const { press, world } = await startEmpty(t);
  const { fetch } = globalThis;
  rush(t);
  t.mock.method(globalThis, "fetch", async (address, options) => {
    if (options?.method === "PUT" && address.startsWith(world.addresses.radarr)) world.moods.radarr = "closed";
    return fetch(address, options);
  });
  const [first, ...others] = await press();
  assert.equal(first, "Set up Radarr: It keeps running into a problem. Restart your PC, then try again.");
  assert.deepEqual(others, []); // its links wait for it
  assert.deepEqual(world.setup.sonarr.who, you);
});

test("you click No when Windows asks: it says so. And next time you can still pick another password", async (t) => {
  const { pc, look, press, world } = await startEmpty(t);
  t.mock.method(pc, "install", async () => { throw new Problem("You clicked No."); }, { times: 1 });
  assert.deepEqual(await press(), ["Install the apps: You clicked No."]);
  assert.equal((await look()).steps.filter(isWaiting).length, 6); // that's not their fault, so they don't turn red
  assert.deepEqual(await press({ password: "another one" }), []);
  assert.equal(world.setup.qbittorrent.who.password, "another one");
});

test("it couldn't get one of the five: it says which one, sets up the others, and next time it only gets that one", async (t) => {
  const { pc, look, press } = await startEmpty(t);
  const { install } = pc;
  const { mock } = t.mock.method(pc, "install");
  mock.mockImplementationOnce((types) => install(types.filter((type) => type !== "prowlarr")));
  assert.deepEqual(await press(), [
    `Install the apps: Couldn't install Prowlarr. Try again first. If that doesn't help, check your internet and the free space on your C: drive, and update App Installer in the Microsoft Store. ${scanner}You can also install them yourself, from their own websites.`,
  ]);
  assert.deepEqual((await look()).steps.filter(isWaiting).map((step) => step.name), ["Set up Prowlarr", "Connect the apps"]);
  assert.deepEqual((await look()).missing, ["Prowlarr"]);
  assert.deepEqual(await press(), []);
  assert.deepEqual(mock.calls[1].arguments, [["prowlarr"]]);
});

test("the apps you had already stay the way you like them", async (t) => {
  const { pc, ask, press, world } = await startEmpty(t, ["prowlarr"]);
  const { mock } = t.mock.method(pc, "keepInside");
  world.programs.jellyfin = "missing"; // it does run, but not from its usual folder
  const { radarr, sonarr, qbittorrent, jellyfin } = world.setup;
  qbittorrent.keys = 0;
  for (const app of [radarr, sonarr]) {
    Object.assign(app, { login: false, loginFor: "disabledForLocalAddresses" }); // on your own Wi-Fi you walk right in
    app.sizes[0].maxSize = 100;
    app.profiles[1].items[2].allowed = true;
    app.names.seriesFolderFormat = "{Series Title}";
  }
  radarr.folders = [(jellyfin.folders[0] = "C:\\Users\\YOU\\OneDrive\\Movies")];
  sonarr.isOld = true;
  const yours = () => structuredClone({ radarr: { ...radarr, links: [] }, sonarr: { ...sonarr, links: [] }, qbittorrent, jellyfin, network: world.network });
  const before = yours();
  assert.deepEqual(await press(), [
    "Set up qBittorrent: You already had this app, with its own password. Connect it under Apps, then come back and try again.",
    "Set up Jellyfin: You already had this app, with its own password. Connect it under Apps, then come back and try again.",
  ]);
  assert.deepEqual(yours(), before);

  // So you do that, and you get Sonarr's newest version. Then you press again. Now they get their links, and nothing else.
  sonarr.isOld = before.sonarr.isOld = false;
  for (const type of ["qbittorrent", "jellyfin"]) await ask("/api/connect", { type, address: world.addresses[type], key: "pretend-key" });
  assert.deepEqual(await press(), []);
  assert.deepEqual([radarr.links.length, sonarr.links.length], [2, 2]);
  assert.deepEqual(yours(), before);
  assert.deepEqual(mock.calls.map((call) => call.arguments[0]), ["Prowlarr"]); // the only one of the three that you didn't have
});

test("you had qBittorrent, and it has a key already: that's in its own file, so it doesn't need your password", async (t) => {
  const { press, world } = await startEmpty(t, ["radarr"]);
  world.setup.jellyfin.who = you;
  const before = structuredClone(world.setup.qbittorrent);
  assert.deepEqual(await press(), []);
  assert.deepEqual(world.setup.qbittorrent, before);
});

test("you had Radarr, with Transmission switched on in there: it still gets its link to qBittorrent, and Transmission stays yours", async (t) => {
  const { press, world } = await startEmpty(t, ["qbittorrent"]);
  world.setup.jellyfin.who = you;
  const extra = { id: 9, name: "Transmission", implementation: "Transmission", protocol: "torrent", enable: true, fields: [] };
  world.setup.radarr.links = [extra];
  assert.deepEqual(await press(), []);
  const [same, ...others] = world.setup.radarr.links;
  assert.deepEqual(same, extra);
  assert.ok(others.some((one) => one.implementation === "QBittorrent" && one.enable));
});

test("you had Jellyfin, and it looks in other folders: it says which ones to add, and leaves that to you", async (t) => {
  const { ask, press, world } = await startEmpty(t, ["radarr", "sonarr", "prowlarr", "qbittorrent"]);
  const { jellyfin } = world.setup;
  jellyfin.folders = ["E:\\Movies"];
  await ask("/api/connect", { type: "jellyfin", address: world.addresses.jellyfin, key: "pretend-key" });
  const [first, ...others] = await press();
  assert.match(first, /^Set up Jellyfin: It doesn't look in D:\\data\\media\\movies and D:\\data\\media\\tv yet/);
  assert.deepEqual(others, []);
  assert.deepEqual(jellyfin.folders, ["E:\\Movies"]);

  jellyfin.folders = ["E:\\Movies", "d:\\Data\\media\\"]; // you added the one around both
  assert.deepEqual(await press(), []);
  for (const folder of ["/movies", "\\\\nas\\movies"]) { // it lives in a container, or your movies are on another PC
    jellyfin.folders = [folder];
    assert.deepEqual(await press(), []);
  }
});

test("you had Radarr and Sonarr, and you only get Jellyfin: it says so when that one doesn't look in your own folders", async (t) => {
  const { ask, press, world } = await startEmpty(t, ["jellyfin"]);
  const { radarr, sonarr, jellyfin } = world.setup;
  radarr.folders = ["E:\\Movies", "F:\\Old movies"];
  sonarr.folders = ["E:\\TV"];
  world.gone = "F:\\Old movies"; // nothing new can land on a drive that isn't there anymore
  await ask("/api/connect", { type: "qbittorrent", address: world.addresses.qbittorrent, key: "pretend-key" });
  const [first, ...others] = await press();
  assert.match(first, /^Set up Jellyfin: It doesn't look in E:\\Movies and E:\\TV yet, so what lands there won't show up\./);
  assert.deepEqual(others, []);

  jellyfin.folders.push("E:\\Movies", "E:\\TV"); // so you add them
  assert.deepEqual(await press(), []);
});

test("Radarr doesn't answer for a moment, right when Jellyfin is done: that's no reason to call Jellyfin wrong", async (t) => {
  const { press, world } = await startEmpty(t);
  const { fetch } = globalThis;
  let hasKey = false; // from then on, the first question about folders is for Jellyfin's step
  const { mock } = t.mock.method(globalThis, "fetch", async (address, options) => {
    hasKey ||= address.includes("/Auth/Keys");
    if (!hasKey || address !== `${world.addresses.radarr}/api/v3/rootfolder`) return fetch(address, options);
    mock.restore();
    throw new TypeError("fetch failed");
  });
  assert.deepEqual(await press(), []);
  assert.equal(globalThis.fetch, fetch); // so that question did come by
});

test("your password is in no answer, in no file and in no log", async (t) => {
  const { pc, ask, begin, finish, press, folder } = await startEmpty(t);
  const seen = [];
  for (const way of ["log", "info", "warn", "error"]) t.mock.method(console, way, (...words) => void seen.push(inspect(words, { depth: 9 })));
  t.mock.method(pc, "makeFolders", async () => { throw new Error("the disk is full"); }, { times: 1 }); // a mistake ends up in the log
  seen.push(inspect(await begin(), { depth: 9 }));
  await finish((now) => seen.push(inspect(now, { depth: 9 })));
  await press();
  for (const question of ["find", "checkup"]) seen.push(inspect(await ask(`/api/${question}`, {}), { depth: 9 }));
  for (const name of await readdir(folder)) seen.push(await readFile(path.join(folder, name), "utf8"));
  const text = seen.join("\n");
  assert.match(text, /the disk is full/);
  assert.match(text, /pretend-key/); // the files are in there too
  assert.ok(!text.includes(you.password));
});

test("a name, a password or a drive that's no good: it says so, and does nothing", async (t) => {
  const { begin, look, world } = await startEmpty(t);
  const wrong = [
    [/3 to 20 letters and numbers/, { name: undefined }, { name: "jo" }, { name: "a".repeat(21) }, { name: "jo smith" }, { name: "sam=1" }],
    [/8 letters or longer/, { password: undefined }, { password: "1234567" }],
    [/That drive isn't there anymore/, { drive: undefined }, { drive: "E:" }],
  ];
  for (const [words, ...tries] of wrong) {
    for (const more of tries) {
      const { number, answer } = await begin(more);
      assert.equal(number, 400, inspect(more));
      assert.match(answer.error, words);
    }
  }
  const { busy, steps } = await look();
  assert.deepEqual({ busy, steps }, { busy: false, steps: [] });
  assert.deepEqual(world.onDisk, []);
});

test("while it's busy you see how far it is, and a second click gets a no", async (t) => {
  const { pc, begin, look, finish, world } = await startEmpty(t);
  t.mock.timers.enable({ apis: ["setInterval"] }); // it counts every second, and here we say when a second is over
  const { install } = pc;
  const two = Promise.withResolvers();
  const rest = Promise.withResolvers();
  t.mock.method(pc, "install", async (types) => {
    await install(types.slice(0, 2));
    two.resolve();
    await rest.promise;
    await install(types.slice(2));
  });

  const clicks = await Promise.all([begin(), begin()]);
  assert.deepEqual(clicks.map((one) => one.number).sort(), [200, 400]);
  assert.equal(clicks.find((one) => one.number === 400).answer.error, "It's already running.");

  await two.promise;
  world.isInstalling = true; // it only counts after your Yes
  t.mock.timers.tick(1000);
  const { busy, drives, missing, steps } = await look();
  assert.deepEqual({ busy, drives, missing }, { busy: true, drives: [], missing: [] });
  assert.deepEqual(steps.slice(0, 2), [
    { name: "Install the apps", state: "busy", words: "2 of 5 installed" },
    { name: "Create the folders", state: "waiting" },
  ]);
  rest.resolve();
  assert.deepEqual(await finish(), []);
});

test("another program is at qBittorrent's door: it says so before it gets anything", async (t) => {
  const { pc, begin, press, world } = await startEmpty(t);
  const { mock } = t.mock.method(pc, "install");
  world.moods.qbittorrent = "rubbish";
  const { number, answer } = await begin();
  assert.equal(number, 400);
  assert.match(answer.error, /^Another program is in the way of qBittorrent\. It uses port \d+\./);
  assert.equal(mock.callCount(), 0);

  world.moods.qbittorrent = "closed"; // you closed that program
  assert.deepEqual(await press(), []);
});

test("it only works on Windows, and anywhere else it says so", async (t) => {
  const { begin, look, world } = await startEmpty(t);
  world.drives = null;
  const { first, halfway, ...now } = await look();
  assert.deepEqual(now, { can: false, drives: [], known: [], missing: [], busy: false, steps: [] });
  assert.equal((await begin()).number, 400);
});

test("a real PC needs time: a program that starts slowly gets it, and Sonarr too while it gets its newest version", async (t) => {
  const { press, world } = await startEmpty(t);
  world.secondsEach = 0.03;
  assert.deepEqual(await press(), []);
  assert.equal(world.setup.sonarr.isOld, false);
});

test("Sonarr can't see which versions there are: it stays old, so its link to qBittorrent has to wait", async (t) => {
  const { press, world } = await startEmpty(t);
  rush(t);
  world.noUpdates = true;
  const [first, ...others] = await press();
  assert.match(first, /^Connect the apps: Not finished yet: Sonarr to qBittorrent.* Open Setup for more\.$/);
  assert.deepEqual(others, []);
  world.noUpdates = false;
  assert.deepEqual(await press(), []);
});

test("Sonarr doesn't come back with its newest version: it says so, and goes on with the others", async (t) => {
  const { begin, finish, world } = await startEmpty(t);
  Object.defineProperty(world.setup.sonarr, "isOld", { get: () => true, set() {} }); // whatever you do, it stays old
  rush(t);
  await begin();
  const said = new Set();
  const [first, ...others] = await finish((now) => said.add(now.steps[4].words));
  assert.ok(said.has("Getting its newest version."));
  assert.equal(first, "Set up Sonarr: It's still getting its newest version. Try again in a few minutes.");
  assert.deepEqual(others, []); // it's too old for its link to qBittorrent, but you've read that already
});

test("you had qBittorrent, and its web page is off: it says where to switch that on", async (t) => {
  const { pc, look, press, world } = await startEmpty(t, ["radarr"]);
  world.moods.qbittorrent = "closed";
  assert.deepEqual((await look()).missing, ["Radarr"]); // it's closed, and it is on this PC
  t.mock.method(pc, "open", async () => {}); // it opens, and its page stays off
  rush(t);
  assert.match((await press())[0], /^Set up qBittorrent: Its web page doesn't open\. .*Tools > Options > WebUI/);
});

test("you had qBittorrent in another folder: it isn't missing, and its settings stay yours", async (t) => {
  const { pc, look, press, world } = await startEmpty(t);
  world.elsewhere = ["qbittorrent"]; // only Windows knows where that is
  const mine = { name: "me", password: "my own password" };
  world.setup.qbittorrent.who = mine;
  assert.deepEqual((await look()).missing, ["Radarr", "Sonarr", "Prowlarr", "Jellyfin"]);
  const got = t.mock.method(pc, "install");
  const { open } = pc;
  t.mock.method(pc, "open", async (type) => type !== "qbittorrent" && open(type)); // its web page is off
  rush(t);
  assert.match((await press())[0], /^Set up qBittorrent: Its web page doesn't open\. .*Tools > Options > WebUI/);
  assert.deepEqual(got.mock.calls[0].arguments[0], ["radarr", "sonarr", "prowlarr", "jellyfin"]);
  assert.equal(world.setup.qbittorrent.who, mine);
  assert.equal(world.network.save_path, "C:\\Users\\YOU\\Downloads");
});

test("it was still counting when it went wrong: you read what's wrong, and not how many there are", async (t) => {
  const { pc, begin, look } = await startEmpty(t);
  let asked = 0;
  t.mock.method(pc, "isInstalling", async () => {
    if (asked++) await wait(300); // Windows takes its time
    return asked;
  });
  t.mock.method(pc, "install", async () => {
    await wait(1100); // it counts once a second
    throw new Problem("Couldn't install it.");
  });
  await begin();
  await wait(1700);
  const [first] = (await look()).steps;
  assert.ok(asked > 1);
  assert.deepEqual([first.state, first.words], ["problem", "Couldn't install it."]);
});

test("the first try takes all the time there is: you still get a second one", async () => {
  let tries = 0;
  const slow = async () => {
    await wait(30);
    return ++tries === 2 && "yes";
  };
  assert.equal(await until(slow, 0.01), "yes");
});

// Uninstalling a program leaves its settings behind. So it comes back with the name and password from then.
const longAgo = { name: "sam", password: "from long ago" };

test("you uninstalled them last year, and their settings are still here: you get them again, and what you fill in now counts", async (t) => {
  const { look, press, world } = await startEmpty(t);
  const { radarr, sonarr, prowlarr, qbittorrent, jellyfin } = world.setup;
  world.left = ["radarr", "sonarr", "prowlarr"];
  for (const app of [radarr, sonarr, prowlarr]) Object.assign(app, { login: true, who: longAgo, host: { launchBrowser: false } });
  radarr.folders = ["C:\\old movies", "D:\\data\\media\\movies"];
  sonarr.folders = ["C:\\old shows"];
  qbittorrent.who = longAgo;
  assert.equal((await look()).missing.length, 5);

  assert.deepEqual(await press(), []);
  for (const app of [radarr, sonarr, prowlarr, qbittorrent, jellyfin]) assert.deepEqual(app.who, you);
  assert.deepEqual([radarr.folders, sonarr.folders], [["D:\\data\\media\\movies"], ["D:\\data\\media\\tv"]]); // Jellyfin only looks there
  assert.equal(world.network.current_network_interface, "not-picked-yet"); // so its downloads wait for your VPN too

  const before = photo(world);
  assert.deepEqual(await press({ password: "something else" }), []); // from now on it's yours, so it stays
  assert.deepEqual(photo(world), before);
});

test("a Jellyfin from last year still has the password from then: it says so, and what you can do", async (t) => {
  const { ask, press, world } = await startEmpty(t);
  const { jellyfin } = world.setup;
  Object.assign(jellyfin, { isNew: false, who: longAgo, folders: ["D:\\data"] });
  const advice = /^Set up Jellyfin: It was on this PC before, .* Enter them under Apps, next to Jellyfin\. .* uninstall Jellyfin /;
  assert.match((await press())[0], advice);
  assert.match((await press())[0], advice); // you did nothing in between, so it says all of that again

  // You do still know that password. So you fill it in under Apps. From then on it's one you had already.
  await ask("/api/connect", { type: "jellyfin", address: world.addresses.jellyfin, user: longAgo.name, password: longAgo.password });
  assert.deepEqual(await press(), []);
  assert.deepEqual(jellyfin.who, longAgo);
});

test("qBittorrent opens too late, and then you fill in another password: once you connect it yourself, it's done", async (t) => {
  const { ask, pc, press, world } = await startEmpty(t);
  rush(t);
  const { open } = pc;
  const { mock } = t.mock.method(pc, "open", async (type) => type === "qbittorrent" || open(type));
  assert.match((await press())[0], /^Set up qBittorrent: Its web page doesn't open\./);
  mock.restore();
  await open("qbittorrent");
  assert.match((await press({ password: "another one" }))[0], /^Set up qBittorrent: .*connect it under Apps/i);
  await ask("/api/connect", { type: "qbittorrent", address: world.addresses.qbittorrent, key: "pretend-key" });
  assert.deepEqual(await press({ password: "another one" }), []);
  assert.deepEqual([world.setup.qbittorrent.who, world.network.save_path], [you, "D:\\data\\downloads"]);
});

test("you had qBittorrent last year, it opens too late, and then you make a typo in your password: the right one still works", async (t) => {
  const { folder, pc, press, restart, world } = await startEmpty(t);
  await press();
  emptyPC(world, ["qbittorrent"]);
  const file = path.join(folder, "secrets.env"); // we still have a key from then, and the new one doesn't know it
  await writeFile(file, (await readFile(file, "utf8")).replace(/^(QBITTORRENT_API_KEY=).*/m, "$1last-years-key"));
  await restart();
  rush(t);
  const { mock } = t.mock.method(pc, "open", async () => {});
  assert.match((await press())[0], /^Set up qBittorrent: Its web page doesn't open\./);
  mock.restore();
  await pc.open("qbittorrent");
  assert.ok((await press({ password: "correcthorsr" }))[0].startsWith(`Set up qBittorrent: ${notThatOne}`));
  assert.deepEqual(await press(), []);
  assert.deepEqual(world.setup.qbittorrent.who, you);
});

test("something goes wrong, you close Couchstack, and then you fill in another password: it asks for the one from the first time", async (t) => {
  const { pc, press, restart, world } = await startEmpty(t);
  rush(t);
  const { mock } = t.mock.method(pc, "open", async () => {});
  assert.match((await press())[0], /^Set up qBittorrent: Its web page doesn't open\./);
  mock.restore();
  await pc.open("qbittorrent");
  await restart();
  assert.equal((await press({ password: "another one" }))[0], `Set up qBittorrent: ${notThatOne}Otherwise, connect it under Apps, then come back and try again.`);
  assert.deepEqual(await press(), []);
  assert.deepEqual(world.setup.qbittorrent.who, you);
});

test("you pick the smaller drive, and setup stops halfway: next time the page knows which one it was", async (t) => {
  const { ask, begin, look, press, restart, world } = await startEmpty(t);
  assert.equal((await look()).lastDrive, undefined); // so it picks the one with the most room
  await begin({ drive: "E:" });
  assert.equal((await look()).lastDrive, undefined); // that one isn't there, so nothing started
  const stopped = stopAfter(t, "POST /Startup/User");
  await begin({ drive: "C:" });
  await stopped;
  await restart();
  assert.equal((await look()).lastDrive, "C:");
  assert.deepEqual(await press({ drive: "C:" }), []);

  // From the whole app you can press the button too. That one isn't your first time, so it only counts until you close Couchstack.
  await ask("/api/first", { step: "over" });
  await restart();
  emptyPC(world, ["jellyfin"]);
  await press({ drive: "D:" });
  assert.equal((await look()).lastDrive, "D:");
});

test("your own qBittorrent takes the name and password you filled in: its folder and its VPN still stay yours", async (t) => {
  const { press, world } = await startEmpty(t, ["radarr"]);
  world.setup.jellyfin.who = you;
  Object.assign(world.setup.qbittorrent, { who: you, keys: 0 });
  Object.assign(world.network, { current_network_interface: "", save_path: "E:\\Torrents" });
  assert.deepEqual(await press(), []);
  assert.deepEqual([world.network.current_network_interface, world.network.save_path], ["", "E:\\Torrents"]);
});

test("your own qBittorrent was closed, and it lets everybody on this PC in without a key: it still gets one for us", async (t) => {
  const { folder, press, world } = await startEmpty(t, ["radarr"]);
  world.setup.jellyfin.who = you;
  Object.assign(world.setup.qbittorrent, { who: you, keys: 0 });
  world.moods.qbittorrent = "closed";
  const { fetch } = globalThis;
  t.mock.method(globalThis, "fetch", (address, options) => {
    const isEmpty = address.startsWith(world.addresses.qbittorrent) && options?.headers?.Authorization === "Bearer ";
    return fetch(address, isEmpty ? { ...options, headers: { Authorization: "Bearer pretend-key" } } : options);
  });
  assert.deepEqual(await press(), []);
  assert.match(await readFile(path.join(folder, "secrets.env"), "utf8"), /^QBITTORRENT_API_KEY=pretend-key$/m);
});

test("your own qBittorrent is older than 5.2, so it has no keys: it says what to do, and changes nothing in there", async (t) => {
  const { press, world } = await startEmpty(t, ["radarr"]);
  Object.assign(world.setup.qbittorrent, { isOld: true, keys: 0 });
  const before = structuredClone(world.network);
  assert.match((await press())[0], /^Set up qBittorrent: You already had this app, /); // an old one says no in another way
  world.setup.qbittorrent.who = you;
  assert.match((await press())[0], /^Set up qBittorrent: It's too old to have a key\. Update qBittorrent first/);
  assert.deepEqual(world.network, before);
});

// Another program, at a door of its own. heard is what it got to hear. answers says what it knows, by address.
async function startOther(t, answers = {}) {
  const heard = [];
  const other = http.createServer(async (req, res) => {
    heard.push(`${req.method} ${req.url} ${await text(req)}`);
    const [number, body] = answers[req.url] ?? [404, "<h1>Not Found</h1>"];
    res.writeHead(number).end(body);
  }).listen(0, "127.0.0.1");
  await once(other, "listening");
  t.after(() => other.close());
  return { heard, port: String(other.address().port) };
}

test("another program is at the door of your own qBittorrent: it never gets to hear your password", async (t) => {
  const { press, world } = await startEmpty(t, ["radarr"]);
  const { heard, port } = await startOther(t);
  world.addresses.qbittorrent = `http://127.0.0.1:${port}`;
  rush(t);
  assert.match((await press())[0], new RegExp(`^Set up qBittorrent: Another program uses its port, ${port}\\. .* connect it under Apps\\.$`));
  assert.ok(heard.length > 0);
  assert.ok(!heard.join("\n").includes(you.password), heard.find((one) => one.includes(you.password)));
});

test("another program is at qBittorrent's second door, the one for a VPN box: that's no problem", async (t) => {
  const { pc, press } = await startEmpty(t);
  const { port } = await startOther(t);
  const { doorsOf } = pc;
  t.mock.method(pc, "doorsOf", (type) => (type === "qbittorrent" ? [...doorsOf(type), port] : doorsOf(type)));
  assert.deepEqual(await press(), []);
});

test("Kodi and SABnzbd say no to strangers, like qBittorrent: it isn't fooled, and they never get to hear your password", async (t) => {
  const { pc, begin, press } = await startEmpty(t);
  const no = [403, ""];
  const { heard, port } = await startOther(t, { "/api/v2/app/buildInfo": no, "/api/v2/nothing": no, "/api/v2/auth/login": no });
  const { doorsOf } = pc;
  let doors = [port]; // at qBittorrent's own door
  t.mock.method(pc, "doorsOf", (type) => (type === "qbittorrent" ? doors : doorsOf(type)));
  const { number, answer } = await begin();
  assert.equal(number, 400);
  assert.match(answer.error, /^Another program is in the way of qBittorrent\. It uses port \d+\./);

  doors = [...doorsOf("qbittorrent"), port]; // at its second door, the one for a VPN box
  assert.deepEqual(await press(), []);
  assert.ok(!heard.join("\n").includes(you.password));
});

test("it can't make folders on the drive you picked: it says so before Windows gets anything, and then you pick another one", async (t) => {
  const { pc, begin, look, press, world } = await startEmpty(t);
  t.mock.method(console, "error", () => {}); // the log gets to hear why
  const { mock } = t.mock.method(pc, "install");
  t.mock.method(pc, "makeFolders", async () => { throw new Error("EPERM: operation not permitted, mkdir 'D:\\data'"); }, { times: 1 });
  const { number, answer } = await begin();
  assert.equal(number, 400);
  assert.match(answer.error, /folders on drive D:.* pick another drive,/);
  assert.equal((await look()).busy, false);
  assert.equal(mock.callCount(), 0);
  assert.deepEqual(await press({ drive: "C:" }), []);
  assert.equal(world.network.save_path, "C:\\data\\downloads");
});

test("your own Sonarr is too old for qBittorrent's key: it says so, and where you update it. After that it works", async (t) => {
  const { press, world } = await startEmpty(t, ["radarr"]);
  const { sonarr, qbittorrent, jellyfin } = world.setup;
  qbittorrent.who = jellyfin.who = you;
  sonarr.isOld = true;
  rush(t);
  const [problem] = await press();
  assert.match(problem, /Sonarr to qBittorrent.*\. Sonarr is too old to use that key\. Update it first: in Sonarr, open System > Updates\./);
  assert.equal(sonarr.isOld, true); // when it gets a newer version is up to you
  sonarr.isOld = false; // so you do that
  assert.deepEqual(await press(), []);
});

test("you lost your password, so you uninstall all five to start over: it gets them again, and they take your new one", async (t) => {
  const { folder, look, press, restart, world } = await startEmpty(t);
  await press();
  const { addresses, setup } = world;
  for (const type of Object.keys(setup)) {
    world.programs[type] = "missing";
    world.moods[type] = "closed";
  }
  // Three of them had another address back then. The new ones are at their usual doors.
  const old = { radarr: addresses.radarr.replace("127.0.0.1", "localhost"), sonarr: "http://127.0.0.1:1", qbittorrent: "http://127.0.0.1:2" };
  const file = path.join(folder, "apps.json");
  const apps = JSON.parse(await readFile(file, "utf8")).map((app) => ({ ...app, address: old[app.type] ?? app.address }));
  await writeFile(file, JSON.stringify(apps));
  await restart();
  rush(t); // does it only knock at the old addresses? Then you hear that right away
  world.left = ["radarr", "sonarr", "prowlarr"];
  Object.assign(setup.jellyfin, { isNew: true, who: null, folders: [], keys: [] }); // Jellyfin asks if it can take its data along
  const { missing, known } = await look();
  assert.deepEqual([missing.length, known], [5, missing]); // it knows all five, so your page asks if they're only closed
  assert.deepEqual(await press({ password: "a new password" }), []);
  for (const [name, app] of Object.entries(setup)) assert.equal(app.who.password, "a new password", name);
});

test("you get qBittorrent a second time, at the same address: it doesn't know when to stop sharing, so it gets told again", async (t) => {
  const { folder, press, restart, world } = await startEmpty(t);
  await press();
  const file = path.join(folder, "seeding.json");
  await writeFile(file, JSON.stringify({ isSet: true }));
  world.programs.qbittorrent = "missing";
  world.moods.qbittorrent = "closed";
  await restart();
  assert.deepEqual(await press(), []);
  assert.equal(JSON.parse(await readFile(file, "utf8")).isSet, false);
});

test("your Radarr is on another PC, and that one is off: it doesn't get you a second one, and it doesn't wait for it", { timeout: 20_000 }, async () => {
  const radarr = { type: "radarr", name: "Radarr", address: "http://nas.invalid:7878", key: "abc" }; // invalid is a name that never works
  const nothing = async () => {};
  const pc = {
    drives: async () => [{ name: "C:", free: 1 }], has: () => false, doorsOf: () => [1], readConfig: async () => null,
    makeFolders: nothing, keepInside: nothing, writeFirstSettings: nothing, install: nothing, otherVpn: nothing, findPrograms: nothing, sleepsAfter: async () => 0,
  };
  const { "GET /api/fresh": look, "POST /api/fresh": press } = makeFresh({ stack: { radarr, list: [radarr] }, pc, first: { now() {}, last: () => ({}), async begin() {}, async finish() {} } });
  assert.deepEqual((await look()).missing, ["Sonarr", "Prowlarr", "qBittorrent", "Jellyfin"]);
  await press({ body: { ...you, drive: "C:" } });
  while ((await look()).busy) await wait(20);
  assert.equal((await look()).steps[3].words, "It isn't running. Open it, or restart the PC it's on. Then try again.");
});

test("you have Emby, at the same door as Jellyfin: it says so before it gets anything, and Emby never hears your password", async (t) => {
  const { begin, world } = await startEmpty(t);
  // It looks a lot like Jellyfin, because one was made out of the other. Only its name isn't in there.
  const { heard, port } = await startOther(t, { "/System/Info": [401, ""], "/System/Info/Public": [200, '{ "ServerName": "PC", "Version": "4.9" }'] });
  world.addresses.jellyfin = `http://127.0.0.1:${port}`;
  const { number, answer } = await begin();
  assert.equal(number, 400);
  assert.match(answer.error, new RegExp(`^Another program is in the way of Jellyfin\\. It uses port ${port}\\.`));
  assert.ok(heard.length > 0);
  assert.ok(!heard.join("\n").includes(you.password));
});

test("you load the page again right after you press the button: there are no steps yet, and it still goes on", async (t) => {
  const page = new URL("../public/fresh.js", import.meta.url);
  if (!(await readFile(page).catch(() => null))) return; // no page, nothing to check
  const parts = {}; // a page with nothing on it, so only what the script itself puts there
  const makePart = () => ({ children: [], querySelector: makePart, querySelectorAll: () => [], matches: () => false, classList: { add() {}, toggle() {}, remove() {} }, addEventListener() {}, animate() {}, replaceChildren() {} });
  const document = { documentElement: { dataset: { rex: "off" } }, querySelector: (id) => (parts[id] ??= makePart()) };
  Object.assign(globalThis, { document, location: { hostname: "localhost" }, addEventListener() {} });
  t.mock.method(globalThis, "setTimeout", () => {}); // so it asks once
  t.mock.method(globalThis, "setInterval", () => {}); // and the update button does too
  const now = { can: true, drives: [], missing: [], busy: true, steps: [] }; // Windows takes a second or more to say which drives there are
  t.mock.method(globalThis, "fetch", async () => ({ ok: true, json: async () => now }));
  await import(page);
  await new Promise(setImmediate);
  assert.match(parts["#title"].textContent, /^(Getting ready|Setting it all up\. 0 of 0 done\.)$/);
});

test("you leave Proton VPN checked: it comes along with the five, and Windows asks once", async (t) => {
  const { look, begin, finish, world, ask } = await startEmpty(t);
  assert.equal((await look()).vpn, null);
  await begin({ proton: "on" });
  const counts = new Set();
  assert.deepEqual(await finish(({ steps }) => counts.add(steps[0]?.words?.split(" of ")[1])), []);
  assert.equal(world.programs.proton, "new");
  assert.equal((await look()).vpn, "Proton VPN");
  const { proton, cards, light } = (await ask("/api/vpn")).answer;
  assert.deepEqual([proton, cards, light.paused], [true, [], true]); // you still have to sign in, and until then nothing downloads
});

test("you uncheck Proton VPN, or have another VPN: you don't get it", async (t) => {
  const { look, press, world, ask } = await startEmpty(t);
  world.otherVpn = "Another VPN";
  assert.equal((await look()).vpn, "Another VPN");
  assert.deepEqual(await press(), []);
  assert.equal(world.programs.proton, "missing");
  assert.equal((await ask("/api/vpn")).answer.proton, false);
});

test("Proton VPN couldn't be installed: the five go on without it", async (t) => {
  const { press, world, pc } = await startEmpty(t);
  const { install } = pc;
  let asked;
  pc.install = (types) => install((asked = types).filter((type) => type !== "proton"));
  assert.deepEqual(await press({ proton: "on" }), []);
  assert.equal(asked.at(-1), "proton"); // last, so the five never wait for it
  assert.equal(world.programs.proton, "missing");
});

test("you have all five, and only want Proton VPN: it gets that one, and changes nothing else", async (t) => {
  const { press, world, pc } = await startEmpty(t, []);
  const { install } = pc;
  let asked;
  pc.install = (types) => install((asked = types));
  await press({ proton: "on" });
  assert.deepEqual(asked, ["proton"]);
  assert.equal(world.programs.proton, "new");
});

test("does this PC fall asleep by itself? You know from the start that it's one of your own steps", async (t) => {
  const { begin, finish, world } = await startEmpty(t);
  assert.equal((await begin()).answer.sleeps, true);
  await finish();
  world.sleepsAfter = 0;
  assert.equal((await begin()).answer.sleeps, false);
  await finish();
});

test("your downloads are on another PC: then this one may sleep, and it's not a step", async () => {
  const qbittorrent = { type: "qbittorrent", name: "qBittorrent", address: "http://nas.invalid:8080", key: "abc" };
  const nothing = async () => {};
  const pc = {
    drives: async () => [{ name: "C:", free: 1 }], has: () => false, doorsOf: () => [1], readConfig: async () => null,
    makeFolders: nothing, keepInside: nothing, writeFirstSettings: nothing, install: nothing, otherVpn: nothing, findPrograms: nothing, sleepsAfter: async () => 5,
  };
  const first = { now() {}, last: () => ({}), async begin() {}, async finish() {} };
  const { "GET /api/fresh": look, "POST /api/fresh": press } = makeFresh({ stack: { qbittorrent, list: [qbittorrent] }, pc, first });
  assert.equal((await press({ body: { ...you, drive: "C:" } })).sleeps, false);
  while ((await look()).busy) await wait(20);
});

test("Windows tells you when the five are ready, and again when Proton VPN is there", async (t) => {
  const { press, world, ask } = await startEmpty(t);
  world.isInstalling = true;
  await press({ proton: "on" });
  assert.deepEqual(world.told, ["All five apps are installed and connected"]);
  const card = async () => (await ask("/api/checkup", {})).answer.find((one) => one.id === "vpn").proton;
  assert.equal(await card(), "coming");
  world.isInstalling = false;
  for (let i = 0; i < 200 && world.told.length < 2; i++) await wait(5);
  assert.equal(world.told[1], "Proton VPN is installed");
  assert.equal(await card(), "here");
});

test("you turn Proton VPN on, and look at the list again: the checkmark is there right away", async (t) => {
  const { press, world, ask } = await startEmpty(t);
  await press({ proton: "on" });
  const status = async () => (await ask("/api/checkup", {})).answer.find((one) => one.id === "vpn").status;
  assert.equal(await status(), "problem");
  world.vpn = true;
  assert.equal(await status(), "ok");
});

test("Proton VPN takes longer than a quarter of an hour, and you press twice: still one message, and only when it's there", async (t) => {
  const { press, world, ask } = await startEmpty(t);
  world.isInstalling = true;
  for (const time of ["first", "second"]) {
    await press({ proton: "on" });
    world.programs.proton = "missing"; // the pretend one is there at once
  }
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 16 * 60_000 });
  await wait(40);
  const about = () => world.told.filter((one) => one.startsWith("Proton"));
  assert.deepEqual([about(), (await ask("/api/vpn")).answer.hasFailed], [[], false]);
  Object.assign(world, { isInstalling: false }).programs.proton = "new";
  for (let i = 0; i < 200 && !about().length; i++) await wait(5);
  await wait(40);
  assert.deepEqual(about(), ["Proton VPN is installed"]);
});

test("Proton VPN was there before the five were: you get one message, and not two", async (t) => {
  const { press, world } = await startEmpty(t);
  await press({ proton: "on" });
  await wait(50);
  assert.deepEqual(world.told, ["All five apps are installed and connected"]);
});

test("Proton VPN didn't make it: Windows says that too", async (t) => {
  const { press, world, pc, ask } = await startEmpty(t);
  const { install } = pc;
  pc.install = (types) => install(types.filter((type) => type !== "proton"));
  Object.assign(world, { isInstalling: true, vpn: false });
  await press({ proton: "on" });
  world.isInstalling = false;
  const { isComing, hasFailed } = (await ask("/api/vpn")).answer;
  assert.deepEqual([isComing, hasFailed], [false, true]); // the page knows it before Windows says it
  for (let i = 0; i < 200 && world.told.length < 2; i++) await wait(5);
  assert.equal(world.told[1], "Proton VPN didn't install");
  const card = async () => (await ask("/api/checkup", {})).answer.find((one) => one.id === "vpn").proton;
  assert.equal(await card(), "failed");
  world.vpn = true; // you got it yourself, and picked it
  await ask("/api/vpn", { card: (await ask("/api/vpn")).answer.cards[0].value });
  world.vpn = false;
  assert.equal(await card(), undefined);
  pc.install = install;
  await press({ proton: "on" }); // and a second try that works
  assert.equal((await ask("/api/vpn")).answer.hasFailed, false);
});

test("one of the five went wrong: Windows doesn't say that it's ready", async (t) => {
  const { pc, press, world } = await startEmpty(t);
  t.mock.method(pc, "install", async () => { throw new Problem("You clicked No."); }, { times: 1 });
  await press();
  assert.deepEqual(world.told, ["Setup isn't finished yet"]);
});

test("you click No, and wanted Proton VPN too: one message, because it never tried to get that one", async (t) => {
  const { pc, press, world, ask } = await startEmpty(t);
  world.vpn = false;
  t.mock.method(pc, "install", async () => { throw new Problem("You clicked No."); }, { times: 1 });
  await press({ proton: "on" });
  await wait(40);
  assert.deepEqual(world.told, ["Setup isn't finished yet"]);
  assert.deepEqual(await press(), []); // and this time without it
  assert.equal((await ask("/api/checkup", {})).answer.find((one) => one.id === "vpn").proton, undefined);
});

test("it counts the five after you click Yes, and not before", async (t) => {
  const { pc, begin, look, finish, world } = await startEmpty(t);
  const { install } = pc;
  const yes = Promise.withResolvers();
  t.mock.timers.enable({ apis: ["setInterval"] });
  t.mock.method(pc, "install", async (types) => {
    await yes.promise;
    await install(types);
  });
  await begin();
  const words = async () => {
    t.mock.timers.tick(1000);
    await wait(10);
    return (await look()).steps[0].words;
  };
  assert.equal(await words(), undefined);
  world.isInstalling = true;
  assert.equal(await words(), "0 of 5 installed");
  yes.resolve();
  assert.deepEqual(await finish(), []);
});

test("you try again while Proton VPN is still installing: that one doesn't count as your Yes", async (t) => {
  const { pc, begin, look, finish, world } = await startEmpty(t);
  const { install } = pc;
  const yes = Promise.withResolvers();
  world.isInstalling = 1; // from the last time
  t.mock.timers.enable({ apis: ["setInterval"] });
  t.mock.method(pc, "install", async (types) => {
    await yes.promise;
    await install(types);
  });
  await begin();
  const words = async () => {
    await wait(10);
    t.mock.timers.tick(1000);
    await wait(10);
    return (await look()).steps[0].words;
  };
  assert.equal(await words(), undefined);
  world.isInstalling = 2;
  assert.equal(await words(), "0 of 5 installed");
  yes.resolve();
  assert.deepEqual(await finish(), []);
});

test("you close Couchstack during your own steps: it still knows that the eight are done, and that Proton VPN is on its way", async (t) => {
  const { press, look, world, ask, restart } = await startEmpty(t);
  Object.assign(world, { isInstalling: true, vpn: false });
  await press({ proton: "on" });
  world.programs.proton = "missing"; // the pretend one is there at once
  await restart();
  const now = await look();
  assert.deepEqual([now.first, now.isComing, now.steps.length, now.steps.every(({ state }) => state === "done")], ["rest", true, 8, true]);
  world.isInstalling = false; // your PC restarted too, so its installer stopped
  await restart();
  assert.equal((await ask("/api/vpn")).answer.hasFailed, true);
  await ask("/api/first", { step: "over" });
  await restart();
  assert.deepEqual((await look()).steps, []);
});

test("you close Couchstack while it sets up the apps: it still knows about Proton VPN, and Windows tells you when that's there", async (t) => {
  const { begin, look, world, restart } = await startEmpty(t);
  Object.assign(world, { isInstalling: true, vpn: false });
  const stopped = stopAfter(t, "POST /Startup/User");
  await begin({ proton: "on" });
  await stopped;
  world.programs.proton = "missing"; // the pretend one is there at once
  await restart();
  const { halfway, isComing, vpn } = await look();
  assert.deepEqual([halfway, isComing, vpn], [true, true, "Proton VPN"]); // so the form doesn't offer it again
  world.programs.proton = "new";
  world.isInstalling = false;
  for (let i = 0; i < 800 && !world.told?.length; i++) await wait(5);
  assert.deepEqual(world.told, ["Proton VPN is installed"]);
});

test("Proton VPN takes its time: the five go on, and until it's there the page says that it's coming", async (t) => {
  const { press, world, ask, look } = await startEmpty(t);
  world.isInstalling = true;
  assert.deepEqual(await press({ proton: "on" }), []);
  const { answer } = await ask("/api/vpn");
  assert.deepEqual([answer.isComing, answer.proton, (await look()).isComing], [true, false, true]);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 16 * 60_000 }); // stuck
  assert.equal((await ask("/api/vpn")).answer.isComing, false);
  t.mock.timers.reset();
  world.isInstalling = false;
  const now = (await ask("/api/vpn")).answer;
  assert.deepEqual([now.isComing, now.proton], [false, true]);
});

test("every link on a page to another website also works in the window of the app", async () => {
  const main = await readFile(new URL("../desktop/main.js", import.meta.url), "utf8");
  const pages = new URL("../public/", import.meta.url);
  for (const name of (await readdir(pages)).filter((one) => one.endsWith(".html"))) {
    const page = await readFile(new URL(name, pages), "utf8");
    for (const [, link] of page.matchAll(/<a[^>]* href="(https:[^"]+)"/g)) {
      assert.ok(main.includes(`"${new URL(link).href}"`), `${link} on ${name} isn't in the list "outside" of desktop/main.js`);
    }
  }
});
