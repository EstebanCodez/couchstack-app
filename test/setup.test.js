import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { text } from "node:stream/consumers";
import { inspect } from "node:util";
import { startAll, startFakes } from "../fakes/all.js";
import { makeWorld } from "../fakes/world.js";
import { connectApp, findApps, thisPC } from "../server/finder.js";
import { addMovie } from "../server/radarr.js";
import { openSettings } from "../server/settings.js";

const find = async (ask) => Object.fromEntries((await ask("/api/find", {})).answer.map((app) => [app.type, app]));

test("the very first time, the page looks for your apps", async (t) => {
  const { home, ask } = await startAll(t, { fresh: true });
  assert.match(await (await fetch(home)).text(), /(setup|fresh)\.js/);

  const found = await find(ask);
  for (const type of ["radarr", "sonarr", "prowlarr", "qbittorrent"]) assert.equal(found[type].state, "found", type);
  assert.equal(found.jellyfin.state, "key");

  await ask("/api/first", { step: "over" });
  assert.match(await (await fetch(home)).text(), /page\.js/, "from now on it's the normal page");
});

test("nothing to search in yet: it says what to do first", async (t) => {
  const { ask } = await startAll(t, { fresh: true });
  assert.equal((await ask("/api/search?q=nosferatu")).answer.error, "Connect Radarr or Sonarr first, under Apps.");
});

test("on your own PC it reads the files that Radarr and qBittorrent keep their key in", async (t) => {
  const usual = { ...process.env };
  const names = ["ProgramData", "APPDATA", "HOME", "USERPROFILE"]; // the last two say where your own folder is
  const folder = await mkdtemp(path.join(tmpdir(), "couchstack-"));
  for (const name of names) process.env[name] = folder;
  t.after(async () => {
    for (const name of names) {
      if (usual[name]) process.env[name] = usual[name];
      else delete process.env[name];
    }
    await rm(folder, { recursive: true });
  });
  for (const file of ["Radarr/config.xml", "qBittorrent/qBittorrent.ini", ".config/qBittorrent/qBittorrent.conf"]) {
    await mkdir(path.join(folder, path.dirname(file)), { recursive: true });
    await writeFile(path.join(folder, file), `this is ${file}`);
  }
  assert.equal(await thisPC.readConfig("Radarr"), "this is Radarr/config.xml");
  assert.equal(await thisPC.readConfig("Sonarr"), null);
  assert.equal(await thisPC.readConfig("qBittorrent"), "this is qBittorrent/qBittorrent.ini");
  delete process.env.APPDATA; // Linux doesn't have that one
  assert.equal(await thisPC.readConfig("qBittorrent"), "this is .config/qBittorrent/qBittorrent.conf");
});

test("what it finds still works after a restart, and the keys are in their own file", async (t) => {
  const { ask, folder } = await startAll(t, { fresh: true });
  await find(ask);
  await ask("/api/connect", { type: "jellyfin", address: "http://127.0.0.1", key: "nope" });
  const { apps, getSecret } = await openSettings(folder);
  assert.deepEqual(apps.map((app) => app.type), ["radarr", "sonarr", "prowlarr", "qbittorrent"]);
  assert.equal(getSecret(apps[0].key), "pretend-key");
  assert.ok(!(await readFile(path.join(folder, "apps.json"), "utf8")).includes("pretend-key"));
});

test("the very first save makes the folder too, and a new address goes over the old one", async (t) => {
  const home = await mkdtemp(path.join(tmpdir(), "couchstack-"));
  t.after(() => rm(home, { recursive: true }));
  const folder = path.join(home, ".couchstack"); // not there yet, like on every new PC
  const { save } = await openSettings(folder);
  const radarr = { type: "radarr", name: "Radarr", address: "http://127.0.0.1:7878", key: "one" };
  await save(radarr);
  await save({ ...radarr, address: "http://192.168.1.20:7878", key: "two" });
  const { apps, getSecret } = await openSettings(folder);
  assert.deepEqual(apps.map((app) => app.address), ["http://192.168.1.20:7878"]);
  assert.equal(getSecret(apps[0].key), "two");
});

test("you paste a key: it's tried first, and only saved when it works", async (t) => {
  const { ask, world, folder } = await startAll(t, { fresh: true });
  const connect = (more) => ask("/api/connect", { type: "jellyfin", address: world.addresses.jellyfin, key: "pretend-key", ...more });

  assert.match((await connect({ key: "wrong" })).answer.error, /doesn't know this key/);
  assert.match((await connect({ key: "two words" })).answer.error, /That's not a key/);
  assert.match((await connect({ address: "http://" })).answer.error, /That's not an address/);
  assert.match((await connect({ address: world.addresses.radarr })).answer.error, /it isn't Jellyfin/);
  assert.match((await connect({ address: "http://127.0.0.1:1" })).answer.error, /No answer there/);
  assert.deepEqual((await openSettings(folder)).apps, []);

  // From the address bar, without http, and with a space behind the key. People do that.
  const copied = `${world.addresses.jellyfin.replace("http://", "")}/web/index.html#/home`;
  const { answer } = await connect({ address: copied, key: "pretend-key " });
  assert.equal(answer.state, "found");
  assert.equal((await openSettings(folder)).apps[0].address, world.addresses.jellyfin);
});

test("some people have Jellyfin at a longer address: then the whole address bar works too", async (t) => {
  // Like the real one: only the right address gives an answer. All others end at its page.
  const answers = { "http://pc:8096/jellyfin/System/Info": '{ "ProductName": "Jellyfin Server" }' };
  t.mock.method(globalThis, "fetch", async (address) => new Response(answers[address] ?? "<html>"));

  const saved = [];
  await connectApp({ type: "jellyfin", address: "HTTP://pc:8096/jellyfin/web/#/home", key: "abc" }, (app) => saved.push(app.address));
  assert.deepEqual(saved, ["http://pc:8096/jellyfin"]);
});

test("the same for Radarr: its own file says so too, with one word or with two", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response('{ "appName": "Radarr" }'));
  for (const [base, end] of [["", ""], ["/radarr", "/radarr"], ["media/radarr/", "/media/radarr"]]) {
    const pc = { doorsOf: () => [], readConfig: async () => `<Port>7878</Port><ApiKey>abc</ApiKey><UrlBase>${base}</UrlBase>` };
    const saved = [];
    await findApps({}, (app) => saved.push(app.address), pc);
    assert.deepEqual(saved, [`http://127.0.0.1:7878${end}`]);
  }
});

test("qBittorrent's file: 5.3 writes it in another way than 5.2, and a port that isn't in there is 8080", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response('{ "libtorrent": "2.1" }'));
  const before = ["[Preferences]", "WebUI\\APIKey=old", "WebUI\\Port=8091"];
  const files = [
    [before, "http://127.0.0.1:8091", "old"],
    [["[Other]", "Port=1", "[WebUI]", "APIKey=new", "Port=8092", "[More]", "Port=2"], "http://127.0.0.1:8092", "new"],
    [[...before, "[WebUI]", "APIKey=new"], "http://127.0.0.1:8080", "new"], // right after you got 5.3, both can be in there
  ];
  for (const [lines, address, key] of files) {
    const pc = { doorsOf: () => [], readConfig: async (name) => (name === "qBittorrent" ? lines.join("\r\n") : "<Port>1</Port>") };
    const saved = [];
    await findApps({}, (app) => saved.push(app), pc);
    assert.deepEqual(saved, [{ type: "qbittorrent", name: "qBittorrent", address, key }]);
  }
});

test("nobody made a key in qBittorrent yet: it says how, and then it finds that key by itself", async (t) => {
  const { ask, world } = await startAll(t, { fresh: true });
  world.setup.qbittorrent.keys = 0;
  const { state, words, steps, boxes } = (await find(ask)).qbittorrent;
  assert.equal(state, "key");
  assert.match(words, /it has no key yet/);
  assert.match(steps.at(-1), /click Refresh/);
  assert.deepEqual(boxes, []); // nothing to type
  world.setup.qbittorrent.keys = 1;
  assert.equal((await find(ask)).qbittorrent.state, "found");
});

test("qBittorrent doesn't answer: is it closed, or is its web page off? Its file knows", async (t) => {
  const { ask, world } = await startAll(t, { fresh: true });
  Object.assign(world.setup.qbittorrent, { keys: 0, isOff: true });
  world.moods.qbittorrent = "closed";
  const off = (await find(ask)).qbittorrent;
  assert.match(off.words, /its web page is off/);
  assert.match(off.steps.join(" "), /check the box next to Web User Interface/);
  world.setup.qbittorrent.isOff = false;
  assert.match((await find(ask)).qbittorrent.words, /^It doesn't answer\. Open it on your PC\..* After that, click Refresh at the bottom\./);
});

test("your qBittorrent lives in a VPN box: the file on your PC is about another one, so you type its key", async (t) => {
  const { pc, world } = await startAll(t);
  const file = "[WebUI]\r\nPort=1\r\nEnabled=true"; // the one on your PC is closed, and has no key either
  t.mock.method(pc, "readConfig", async (name) => (name === "qBittorrent" ? file : null));
  const { address, boxes } = (await findApps({}, async () => {}, pc)).find((app) => app.type === "qbittorrent");
  assert.deepEqual([address, boxes], [world.addresses.qbittorrent, ["key"]]);
});

// Opens a door for one test, and gives back its address.
async function openDoor(t, answer) {
  const door = http.createServer(answer).listen(0, "127.0.0.1");
  await once(door, "listening");
  t.after(() => door.close());
  return `http://127.0.0.1:${door.address().port}`;
}

test("an address that sends you on, like http to https: there an Add comes in as a question, so don't take it", async (t) => {
  const { ask, world, folder } = await startAll(t, { fresh: true });
  const address = await openDoor(t, (req, res) => res.writeHead(301, { Location: world.addresses.radarr + req.url }).end());
  const { answer } = await ask("/api/connect", { type: "radarr", address, key: "pretend-key" });
  assert.match(answer.error, /copy the address from there/);
  assert.deepEqual((await openSettings(folder)).apps, []);

  const radarr = { name: "Radarr", type: "radarr", address, key: "pretend-key" };
  await assert.rejects(addMovie(radarr, 653), /check its address/);
  assert.equal(world.list.length, 0);
});

test("Radarr at a longer address: the short one sends you on, and the long one gets saved", async (t) => {
  for (const base of ["/radarr", "/media/radarr"]) {
    const { ask, world, folder } = await startAll(t, { fresh: true });
    // Like the real one with a URL Base: it sends you there first, and only there you get an answer.
    const place = await openDoor(t, async (req, res) => {
      if (!req.url.startsWith(`${base}/`)) return res.writeHead(307, { Location: base + req.url }).end();
      const reply = await fetch(world.addresses.radarr + req.url.slice(base.length), { headers: { "X-Api-Key": req.headers["x-api-key"] } });
      res.writeHead(reply.status).end(await reply.text());
    });
    const { answer } = await ask("/api/connect", { type: "radarr", address: `${place}${base}/settings/general`, key: "pretend-key" });
    assert.equal(answer.state, "found");
    assert.equal((await openSettings(folder)).apps[0].address, place + base);
  }
});

test("Jellyfin is still starting: that's slow, and not something else at its door", async (t) => {
  const { ask, world } = await startAll(t, { fresh: true });
  world.moods.jellyfin = "starting";
  assert.match((await find(ask)).jellyfin.words, /Give it a minute/);
});

test("no internet: plain words for a search, for the seasons and for an Add", async (t) => {
  const { ask } = await startAll(t);
  const { fetch } = globalThis;
  t.mock.method(globalThis, "fetch", async (address, options) => {
    if (!String(address).includes("/lookup?")) return fetch(address, options);
    // This is what the real Sonarr said. SkyHook is the place on the internet where it looks up its titles.
    const message = "Search for 'phantom' failed. Invalid response received from SkyHook. Connection refused (skyhook.sonarr.tv:443)";
    return Response.json({ message }, { status: 503 });
  });
  const words = (app) => `${app} can't look up titles right now. Check your internet connection, or try again later.`;
  assert.equal((await ask("/api/search?q=phantom")).answer.error, `${words("Radarr")} ${words("Sonarr")}`);
  assert.equal((await ask("/api/seasons?show=76479")).answer.error, words("Sonarr"));
  assert.equal((await ask("/api/add", { kind: "movie", number: 653 })).answer.error, words("Radarr"));
});

test("a Jellyfin that nobody has set up answers without a key: it says where to do that, and doesn't count as found", async (t) => {
  const body = JSON.stringify({ ProductName: "Jellyfin Server", StartupWizardCompleted: false });
  const jellyfin = http.createServer((request, response) => response.writeHead(200, { "Content-Type": "application/json" }).end(body)).listen(0);
  await once(jellyfin, "listening");
  t.after(() => jellyfin.close());
  const pc = { doorsOf: (type) => [type === "jellyfin" ? jellyfin.address().port : 1], readConfig: async () => null };
  const saved = [];
  const found = await findApps({}, async (app) => saved.push(app), pc);
  const { state, words } = found.find((app) => app.type === "jellyfin");
  assert.equal(state, "new");
  assert.match(words, /not set up yet\. Open Jellyfin in your browser/);
  assert.deepEqual(saved, []);
});

test("closed, taken by something else, or not there at all: each gets its own sentence", async (t) => {
  const { ask, world } = await startAll(t, { fresh: true });
  world.moods.radarr = "closed";
  world.moods.sonarr = "rubbish";
  world.moods.jellyfin = "closed";
  const found = await find(ask);
  assert.match(found.radarr.words, /^It doesn't answer\. .*give it two minutes\..* After that, click Refresh at the bottom\. If its address changed, click Change/);
  assert.match(found.sonarr.words, new RegExp(`^Something answers at ${world.addresses.sonarr}, but it doesn't look like Sonarr`));
  assert.match(found.jellyfin.words, /^Not found on this PC/);
  assert.equal(found.prowlarr.state, "found");
});

test("Radarr got a new key: it's in its own file, so nobody has to type it. For Jellyfin you sign in again", async (t) => {
  const { ask } = await startAll(t, { key: "an-old-key" });
  const found = await find(ask);
  assert.deepEqual([found.radarr.state, found.qbittorrent.state], ["found", "found"]);
  assert.match(found.jellyfin.words, /it doesn't accept the saved key anymore\. Sign in here once/);
  assert.deepEqual(found.jellyfin.boxes, ["user", "password"]);
});

test("behind the quiet button: another way for whoever has it on another PC, or wants to paste a key", async (t) => {
  const { ask, world } = await startAll(t, { fresh: true });
  world.setup.qbittorrent.keys = 0;
  world.moods.sonarr = "closed";
  world.addresses.prowlarr = "http://127.0.0.1:1"; // nobody there
  const found = await find(ask);
  const ways = (type) => found[type].ways.map((way) => [way.label, ...way.boxes]);
  assert.deepEqual(ways("radarr"), [["Change", "address", "key"]]);
  assert.deepEqual(ways("sonarr"), [["Change", "address", "key"]]);
  assert.deepEqual(ways("qbittorrent"), [["Paste a key instead", "key", "address"]]);
  assert.deepEqual(ways("jellyfin"), [["Paste a key instead", "key", "address"]]);

  world.moods.jellyfin = "closed";
  const { jellyfin } = await find(ask);
  assert.equal(jellyfin.state, "missing");
  assert.deepEqual(jellyfin.ways.map((way) => [way.label, ...way.boxes]), [
    ["It's on another PC", "address", "user", "password"],
    ["Paste a key instead", "key", "address"],
  ]);

  // Each way has the words that go with its boxes. And one that works already doesn't sound like a job.
  assert.match(found.radarr.ways[0].words, /^It works, so you can leave this\. .* After that, its key\.$/);
  assert.equal(found.sonarr.ways[0].words, "Enter its address. After that, its key.");
  assert.match(jellyfin.ways[0].words, /^First, its address\. .* Sign in here once with your Jellyfin name and password/);
  assert.match(jellyfin.ways[1].words, /^Make a key in Jellyfin yourself, and paste it here\./);
});

test("localhost and 127.0.0.1 are the same PC: an app you saved with one gets its new key from its file too", async (t) => {
  const { pc, world } = await startAll(t, { fresh: true });
  const address = world.addresses.radarr.replace("127.0.0.1", "localhost");
  const radarr = { type: "radarr", name: "Radarr", address, key: "an-old-key" };
  const found = await findApps({ radarr }, async () => {}, pc);
  assert.equal(found.find((app) => app.type === "radarr").state, "found");
});

test("only Jellyfin ever gets to hear a name and a password", async (t) => {
  const { ask } = await startAll(t, { fresh: true });
  const heard = [];
  const address = await openDoor(t, async (req, res) => {
    heard.push(await text(req));
    res.writeHead(401).end();
  });
  const { answer } = await ask("/api/connect", { type: "radarr", address, user: "sam", password: "correcthorse" });
  assert.match(answer.error, /That's not a key/);
  assert.deepEqual(heard, []);
});

// Signs in to a pretend Jellyfin, the way Apps does it.
const you = { name: "sam", password: "correcthorse" };
async function startJellyfin(t) {
  const all = await startAll(t, { fresh: true });
  Object.assign(all.world.setup.jellyfin, { who: you, keys: [] });
  const signIn = async (user, password, address = all.world.addresses.jellyfin) => (await all.ask("/api/connect", { type: "jellyfin", address, user, password })).answer;
  const tryPass = async (pass) => (await fetch(`${all.world.addresses.jellyfin}/Auth/Keys`, { headers: { Authorization: `MediaBrowser Token="${pass}"` } })).status;
  return { ...all, signIn, tryPass };
}

test("your Jellyfin name and password get it a key of its own. After that it's signed out, and twice doesn't make two", async (t) => {
  const { folder, signIn, tryPass, world } = await startJellyfin(t);
  assert.equal((await signIn(you.name, you.password)).state, "found");
  assert.equal((await signIn(` ${you.name} `, you.password, `${world.addresses.jellyfin}/web/#/home`)).state, "found");
  assert.deepEqual(world.setup.jellyfin.keys, ["Couchstack"]);
  const { apps, getSecret } = await openSettings(folder);
  assert.deepEqual([apps[0].address, getSecret(apps[0].key)], [world.addresses.jellyfin, "pretend-key"]);
  assert.equal(await tryPass("pretend-pass"), 401);
});

test("Jellyfin says no: is it your password, or is it an account that may not make keys?", async (t) => {
  const { folder, signIn, tryPass } = await startJellyfin(t);
  assert.match((await signIn(you.name, "a typo")).error, /^Jellyfin doesn't know that name and password/);
  assert.match((await signIn(" ", you.password)).error, /^Enter your Jellyfin name/);
  assert.match((await signIn("kid", "")).error, /^That account can't make keys/);
  assert.equal(await tryPass("kids-pass"), 401); // signed out again, also when it went wrong
  assert.deepEqual((await openSettings(folder)).apps, []);
});

test("Emby has the same door as Jellyfin, and looks a lot like it: it never gets to hear your password", async (t) => {
  const { signIn } = await startJellyfin(t);
  const heard = [];
  const emby = await openDoor(t, async (req, res) => {
    heard.push(req.url, await text(req));
    if (req.url !== "/System/Info/Public") return res.writeHead(401).end();
    res.end('{ "ServerName": "PC", "Version": "4.9" }');
  });
  assert.match((await signIn(you.name, you.password, emby)).error, /it isn't Jellyfin/);
  assert.deepEqual(heard, ["/System/Info", "", "/System/Info/Public", ""]);
});

test("your Jellyfin password is in no answer, in no file and in no log", async (t) => {
  const { folder, signIn, world } = await startJellyfin(t);
  const seen = [];
  for (const way of ["log", "info", "warn", "error"]) t.mock.method(console, way, (...words) => void seen.push(inspect(words, { depth: 9 })));
  for (const mood of ["closed", "rubbish", "starting", undefined]) {
    world.moods.jellyfin = mood;
    seen.push(inspect(await signIn(you.name, you.password)), inspect(await signIn("somebody", you.password)));
  }
  seen.push(inspect(await signIn(1, you.password))); // that's a mistake in our own code, and those do end up in the log
  for (const name of await readdir(folder)) seen.push(await readFile(path.join(folder, name), "utf8"));
  const all = seen.join("\n");
  assert.match(all, /TypeError/);
  assert.match(all, /pretend-key/); // the files are in there too
  assert.ok(!all.includes(you.password));
});

test("a practice Radarr that's off doesn't turn into your real one", async (t) => {
  const { ask, world } = await startAll(t, { fresh: true });
  const practice = (await find(ask)).radarr.address;
  const real = makeWorld();
  const { servers } = await startFakes(real, { anyPort: true });
  t.after(() => servers.forEach((server) => server.close()));

  world.moods.radarr = "closed";
  world.addresses.radarr = real.addresses.radarr; // this is the one that's open now
  const { radarr } = await find(ask);
  assert.equal(radarr.state, "closed");
  assert.equal(radarr.address, practice);
});

test("a new key only changes its own line in secrets.env", async (t) => {
  const { folder } = await startAll(t, { fresh: true });
  await writeFile(path.join(folder, "secrets.env"), "# my keys\nRADARR_API_KEY=an-old-key\nOTHER=1\n");
  const settings = await openSettings(folder);
  await settings.save({ type: "radarr", name: "Radarr", address: "http://127.0.0.1:7878", key: "a-new-key" });
  assert.equal(await readFile(path.join(folder, "secrets.env"), "utf8"), "# my keys\nOTHER=1\nRADARR_API_KEY=a-new-key\n");
});

test("the page never gets to see a key", async (t) => {
  const { home, ask } = await startAll(t, { fresh: true });
  const { answer } = await ask("/api/find", {});
  assert.ok(!JSON.stringify(answer).includes("pretend-key"));
  assert.equal((await fetch(`${home}/api/find`)).status, 404, "looking has to be asked with POST, so no other website can");
});

test("two apps at the same moment: both are saved, with their keys", async (t) => {
  const { ask, world, folder } = await startAll(t, { fresh: true });
  const connect = (type) => ask("/api/connect", { type, address: world.addresses[type], key: "pretend-key" });
  const answers = await Promise.all([connect("qbittorrent"), connect("jellyfin")]);
  assert.deepEqual(answers.map((one) => one.number), [200, 200]);
  const { apps, getSecret } = await openSettings(folder);
  assert.deepEqual(apps.map((app) => getSecret(app.key)), ["pretend-key", "pretend-key"]);

  // It's still looking, because Jellyfin is slow, and you connect another Radarr. Then that one stays.
  await connect("radarr");
  const other = await startFakes(makeWorld(), { anyPort: true });
  t.after(() => other.servers.forEach((server) => server.close()));
  world.addresses.radarr = other.apps.find((app) => app.type === "radarr").address;
  world.moods.jellyfin = "slow";
  const looking = ask("/api/find", {});
  await connect("radarr");
  await looking;
  assert.equal((await openSettings(folder)).apps.find((app) => app.type === "radarr").address, world.addresses.radarr);
});

test("a settings file still works when a Windows program saved it in its own way", async (t) => {
  const folder = await mkdtemp(path.join(tmpdir(), "couchstack-"));
  t.after(() => rm(folder, { recursive: true }));
  for (const way of ["utf8", "utf16le"]) {
    const write = (name, text) => writeFile(path.join(folder, name), `\uFEFF${text}`, way);
    await write("apps.json", '[{ "name": "Radarr", "type": "radarr", "address": "http://localhost:7878", "key": "K" }]');
    await write("secrets.env", "K=abc\r\n");
    const { apps, getSecret } = await openSettings(folder);
    assert.equal(getSecret(apps[0].key), "abc", way);
  }
});
