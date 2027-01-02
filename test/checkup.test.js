import test from "node:test";
import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { startAll } from "../fakes/all.js";
import { makeBox } from "../fakes/box.js";
import { connectAll } from "../fakes/settings.js";
import { movie, put } from "../fakes/world.js";
import { wakeUp } from "../server/apps.js";
import { awake } from "../server/checks/awake.js";
import { folders, nearlyFull } from "../server/checks/folders.js";
import { thisPC } from "../server/finder.js";

const GB = 1024 ** 3;

// A PC where everything is right, and a way to look at one check.
async function startGood(t) {
  const all = await startAll(t);
  connectAll(all.world);
  const look = async (id) => (await all.ask("/api/checkup", {})).answer.find((one) => one.id === id);
  const press = async (id) => (await all.ask("/api/fix", { id })).answer;
  return { ...all, look, press };
}

test("a good setup: everything is ok, and nothing is a false alarm", async (t) => {
  const { ask } = await startGood(t);
  const { answer } = await ask("/api/checkup", {});
  assert.equal(answer.filter((one) => one.id !== "risky").length, 22);
  assert.deepEqual(answer.filter((one) => one.status !== "ok"), []);
});

// A qBittorrent in a VPN box has other names for its folders.
const inBox = { network: { current_network_interface: "vpn-card", save_path: "/data/downloads" } };

// Switch a site off in Prowlarr, and it's off in the other two as well.
const switchSitesOff = ({ setup }) =>
  [setup.prowlarr, setup.radarr, setup.sonarr].forEach(({ sites }) => Object.assign(sites[0], { enable: false, enableAutomaticSearch: false }));

// Break one thing, and the right check has to notice. Can it fix that? Then all is well after the button.
const breaks = [
  ["login-radarr", /Anyone on your Wi-Fi can open Radarr/, (world) => (world.setup.radarr.login = false)],
  ["login-prowlarr", /Anyone on your Wi-Fi can open Prowlarr/, (world) => (world.setup.prowlarr.login = false)],
  ["vpn", /can go around your VPN/, (world) => (world.network.current_network_interface = "")],
  ["vpn", /uses Wi-Fi/, (world) => (world.network.current_network_interface = "wireless_32768")],
  ["vpn", /Downloads are paused/, (world) => (world.vpn = false)],
  ["folder-radarr", /Radarr has no folder/, (world) => (world.setup.radarr.folders = [])],
  ["folder-radarr", /can't open C:\\data\\media\\movies/, (world) => (world.gone = "C:\\data\\media\\movies")],
  ["folder-radarr", /Your movies are in OneDrive/, (world) => (world.setup.radarr.folders = ["/data/OneDrive/movies"])],
  ["folder-radarr", /^Your C: drive is nearly full: 12 GB left/, (world) => (world.freeSpace = 12.7 * GB)],
  ["drives", /land on drive D/, (world) => (world.network.save_path = "D:\\downloads")],
  ["drives", /land on drive D/, (world) => Object.assign(world, inBox, { otherNames: [{ remotePath: "/data/", localPath: "D:\\data\\" }] })],
  ["drives", /more than one drive: \\\\NAS and C/, (world) => (world.setup.radarr.folders = ["\\\\NAS\\movies"])],
  ["library", /Jellyfin has no libraries/, (world) => (world.setup.jellyfin.folders = [])],
  ["sites", /Prowlarr has no sites/, (world) => ["radarr", "sonarr", "prowlarr"].forEach((app) => (world.setup[app].sites = []))],
  ["sites", /Prowlarr has no sites/, switchSitesOff],
  ["complaints-radarr", /Radarr can't see the folder/, (world) => world.setup.radarr.complaints.push({ source: "RemotePathMappingCheck" })],
  ["complaints-sonarr", /Sonarr reports a problem/, (world) => world.setup.sonarr.complaints.push({ source: "SomethingNew", message: "Beep" })],

  // From here on there's a button.
  ["radarr-qbittorrent", /can't get into qBittorrent/, (world) => (world.setup.radarr.links = [])],
  ["prowlarr-sonarr", /can't get into Sonarr/, (world) => (keyOf(world.setup.prowlarr.links[1]).value = "an old key")],
  ["sonarr-jellyfin", /can't tell Jellyfin/, (world) => (world.setup.sonarr.links[1].onDownload = false)],
  ["sizes-radarr", /Radarr may pick giant files/, (world) => (world.setup.radarr.sizes[2].maxSize = 400)],
  ["sizes-sonarr", /Sonarr may pick giant files/, (world) => delete world.setup.sonarr.sizes[0].maxSize],
  ["sizes-radarr", /Radarr may pick giant files/, (world) => (world.setup.radarr.profiles[1].items[2].allowed = true)],
  ["names", /mix up two shows/, (world) => (world.setup.sonarr.names.seriesFolderFormat = "{Series Title}")],
  ["library", /Jellyfin skips C:\\data\\media\\tv/, (world) => (world.setup.jellyfin.skipped = ["C:\\data\\media\\tv"])],
  ["sites", /Sonarr can't search anywhere/, (world) => (world.setup.sonarr.sites = [])],
  ["awake", /falls asleep after 5 minutes/, (world) => (world.sleepsAfter = 5)],
  ["folder-sonarr", /Your shows are in OneDrive/, ({ setup }) => (setup.jellyfin.folders[1] = (setup.sonarr.folders = ["C:\\Users\\YOU\\OneDrive\\TV"])[0])],
];
const keyOf = (link) => link.fields.find((box) => box.name === "apiKey");

for (const [id, words, breakIt] of breaks) {
  test(`${id} notices: ${words.source}`, async (t) => {
    const { world, look, press } = await startGood(t);
    breakIt(world);
    const found = await look(id);
    assert.equal(found.status, "problem");
    assert.match(found.wrong, words);
    assert.ok(found.why);
    assert.ok(found.button || found.steps || found.address, "say how to fix it");
    assert.doesNotMatch(JSON.stringify(found), /pretend-key/, "no key goes to the page");
    if (found.button) assert.equal((await press(id)).status, "ok");
  });
}

test("qBittorrent lives in a box, and Radarr knows its folders: no false alarm", async (t) => {
  const { world, look } = await startGood(t);
  Object.assign(world, inBox, { otherNames: [{ remotePath: "/data/downloads/", localPath: "C:\\data\\downloads\\" }] });
  assert.equal((await look("drives")).status, "ok");
  world.otherNames = [];
  assert.equal((await look("drives")).status, "unknown"); // nobody told Radarr, so we don't know either

  // Now all of them live in containers. One big folder for everything is fine. With more than one, we can't see which drives those are.
  Object.assign(world.setup.radarr, { folders: ["/data/media/movies"] });
  Object.assign(world.setup.sonarr, { folders: ["/data/media/tv"] });
  assert.equal((await look("drives")).status, "ok");
  world.setup.radarr.folders = ["/movies"];
  assert.equal((await look("drives")).status, "unknown");
});

test("movies on C and shows on D: whatever you do, the next advice isn't to undo it", async (t) => {
  const { look, world } = await startGood(t);
  world.setup.sonarr.folders = ["D:\\data\\media\\tv"];
  for (const place of ["C:\\data\\downloads", "D:\\data\\downloads"]) {
    world.network.save_path = place;
    assert.match((await look("drives")).steps[1], /leave it like this/);
  }
  world.network.save_path = "E:\\downloads"; // on a third one, everything gets copied
  const card = await look("drives");
  assert.equal(card.wrong, "Downloads land on drive E, and your movies and shows are on drive C and D.");
  assert.match(card.steps[1], /Pick a folder on drive C/);
});

test("your downloads run on another PC? Then this one may sleep", async () => {
  const pc = { sleepsAfter: async () => 5 };
  assert.equal(await awake.look({ pc, qbittorrent: { address: "http://192.168.1.20:8080" } }), null);
  assert.match((await awake.look({ pc, qbittorrent: { address: "http://localhost:8080" } })).wrong, /falls asleep/);
});

test("an app on another PC doesn't come back when you restart this one", () => {
  const at = (type, address) => wakeUp({ type, name: type, address });
  assert.match(at("radarr", "http://localhost:7878"), /^Give it two minutes\. If that doesn't help, restart your PC\./);
  assert.match(at("radarr", "http://192.168.1.20:7878"), /restart the PC it runs on\./);
  assert.match(at("qbittorrent", "http://192.168.1.20:8080"), /^Open it on the PC it runs on and/);
});

test("other names with a year or a number in them are fine too", async (t) => {
  const { world, look } = await startGood(t);
  for (const format of ["{Series CleanTitleYear} [tvdbid-{TvdbId}]", "{Series Title} ({Series Year})", "{Series Title} {tvdb-{TvdbId}}", "{Series Title} [imdbid-{ImdbId}]"]) {
    world.setup.sonarr.names.seriesFolderFormat = format;
    assert.equal((await look("names")).status, "ok", format);
  }
});

test("the new folder is on the list, and the movies still point to the old one: that's one card, not two", async (t) => {
  const { world, look } = await startGood(t);
  world.setup.radarr.complaints.push({ source: "RootFolderCheck", message: "Missing root folder: D:\\movies" });
  const card = await look("folder-radarr");
  assert.match(card.wrong, /still point to a folder that's gone/);
  assert.match(card.why, /D:\\movies/);
  assert.match(card.steps.join(" "), /Edit Movies.*Move the Files Myself.*Jellyfin/);
  assert.equal((await look("complaints-radarr")).status, "ok");
  world.gone = "C:\\data\\media\\movies"; // a drive that isn't there comes first
  const drive = await look("folder-radarr");
  assert.match(drive.wrong, /can't open C:/);
  assert.match(drive.steps[0], /plug it in/); // nearly always that's all. The rest stays shut
  assert.match(drive.more.steps.join(" "), /Edit Movies.*Move the Files Myself.*Jellyfin/);
});

const titles = async (ask) => (await ask("/api/status")).answer.notes.map((note) => note.title.replace(/\.$/, "")); // a title has no period, whatever the check says

test("more than one thing wrong with your folders: the worst comes first, here and on the main page", async (t) => {
  const { world, ask, look } = await startGood(t);
  world.setup.radarr.folders = ["C:\\Users\\YOU\\OneDrive\\Movies", "C:\\movies"];
  world.freeSpace = 5.5 * GB;
  assert.match((await look("folder-radarr")).wrong, /nearly full: 5 GB left/); // and OneDrive comes after that
  world.freeSpace = 200 * GB;
  assert.equal((await look("folder-radarr")).status, "ok"); // new movies go to the other folder
  world.freeSpace = 5.5 * GB;
  world.gone = world.setup.sonarr.folders[0];
  await titles(ask); // gone once can be a drive that's asleep. So it looks twice
  assert.match((await titles(ask))[0], /^Sonarr can't open/); // Radarr's drive is full, and this is worse
  world.gone = "C:\\movies";
  assert.match((await look("folder-radarr")).wrong, /^Radarr can't open C:\\movies/);
});

test("one drive is full and there's room on the other: fine for movies. A show stays where it is", async (t) => {
  const { world, ask, look } = await startGood(t);
  world.setup.radarr.folders = ["D:\\movies", "E:\\movies"];
  world.setup.sonarr.folders = ["D:\\tv", "E:\\tv"];
  world.freeIn = { "D:\\movies": 6 * GB, "D:\\tv": 6 * GB };
  assert.equal((await look("folder-radarr")).status, "ok");
  assert.equal((await look("folder-sonarr")).wrong, "Your D: drive is nearly full: 6 GB left.");
  assert.deepEqual(await titles(ask), ["Your D: drive is nearly full: 6 GB left"]);

  // For movies, Add and the check-up talk about the same drive. Or else Add doesn't send you there.
  world.setup.radarr.folders = ["C:\\movies", "E:\\movies"];
  world.freeIn = { "C:\\movies": 3 * GB, "E:\\movies": 5 * GB }; // a new movie goes to the one with the most room
  const { error } = (await ask("/api/add", { kind: "movie", number: 653 })).answer;
  assert.match(error, /^Your E: drive is nearly full: 5 GB left\..* open Setup to see how\.$/);
  assert.equal((await look("folder-radarr")).wrong, "Your E: drive is nearly full: 5 GB left.");

  world.freeIn["E:\\movies"] = 500 * GB; // now all is well, and only what's on C already has a problem
  put(world, movie(world, "Nosferatu"), { wanted: true, folder: "C:\\movies" });
  const again = (await ask("/api/look", { kind: "movie", number: 653 })).answer.error;
  assert.match(again, /^Your C: drive is nearly full: 3 GB left\. Free up \d+ GB to fit this movie\.$/);
  assert.equal((await look("folder-radarr")).status, "ok");
});

test("there's room in OneDrive, and new movies never go there: the card is about the drive they do go to", async (t) => {
  const { world, ask, look } = await startGood(t);
  world.setup.radarr.folders = ["C:\\Users\\YOU\\OneDrive\\Movies", "D:\\movies"];
  world.freeIn = { "D:\\movies": 6 * GB };
  const { error } = (await ask("/api/add", { kind: "movie", number: 653 })).answer;
  assert.match(error, /^Your D: drive is nearly full: 6 GB left\..* open Setup to see how\.$/);
  assert.equal((await look("folder-radarr")).wrong, "Your D: drive is nearly full: 6 GB left.");
});

test("a full drive can't wait for a check-up. The main page says it too, and says it once", async (t) => {
  const { world, ask } = await startGood(t);
  world.freeSpace = 5.5 * GB;
  assert.deepEqual(await titles(ask), ["Your C: drive is nearly full: 5 GB left"]);
  world.freeSpace = 200 * GB;
  assert.equal((await titles(ask)).length, 1); // it looks once a minute
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 61_000 });
  assert.deepEqual(await titles(ask), []);
});

test("a movie of two hours doesn't fit: Add sends you to the check-up, and that one says the same, with the right page in Windows", async (t) => {
  const { world, ask, look } = await startGood(t);
  world.freeSpace = 3.5 * GB;
  movie(world, "Nosferatu").minutes = 120;
  const { error } = (await ask("/api/add", { kind: "movie", number: 653 })).answer;
  assert.match(error, /On your PC, open Setup to see how\.$/);
  const { wrong, why, steps, app, address } = await look("folder-radarr");
  assert.equal(wrong, "Your C: drive is nearly full: 3 GB left.");
  assert.ok(error.startsWith(wrong));
  const [forAdd, onCard] = [error, why].map((words) => Number(words.match(/ree up (\d+) GB/)[1]));
  assert.ok(onCard >= forAdd, "do what the card says, and the movie fits");
  assert.deepEqual([app, address], ["Storage", "ms-settings:storagesense"]);
  assert.match(steps[2], /Make sure Downloads is unchecked/); // or your own files are gone
  assert.equal((await look("folder-sonarr")).wrong, wrong); // the page makes one card of those two

  movie(world, "Metropolis").minutes = 900; // this one can take 37 GB, so the drive doesn't have to be nearly full
  world.freeSpace = 37 * GB;
  const long = (await ask("/api/add", { kind: "movie", number: 19 })).answer.error;
  assert.equal(long.includes("nearly full"), long.includes("Setup"), "it sends you there only when there's a card about it");
  world.freeSpace = 3 * GB;

  // Cleaning up Windows makes no room on another drive, or on another PC.
  world.setup.radarr.folders = ["D:\\movies"];
  const folder = { path: "C:\\movies", freeSpace: 3 * GB };
  const elsewhere = nearlyFull({ type: "radarr", address: "http://192.168.1.20:7878" }, folder, [folder]);
  for (const other of [await look("folder-radarr"), elsewhere]) {
    assert.equal(other.address ?? other.open, undefined);
    assert.doesNotMatch(other.steps.join(" "), /Storage|not enough/);
  }
});

test("Transmission is switched on next to your qBittorrent: the light can't see that one, so you hear about it", async (t) => {
  const { world, look, press } = await startGood(t);
  const extra = { id: 9, name: "Transmission", implementation: "Transmission", protocol: "torrent", enable: true, fields: [] };
  world.setup.radarr.links.push(extra);
  const { status, wrong, why, button, app } = await look("radarr-qbittorrent");
  assert.deepEqual([status, wrong, button, app], ["problem", "Radarr can also download with Transmission.", undefined, "Radarr"]);
  assert.match(why, /^Couchstack can't see if Transmission uses your VPN\./);
  assert.equal((await look("sonarr-qbittorrent")).status, "ok"); // it's only in Radarr

  // Off, or for something else than torrents? Then it's fine.
  for (const change of [{ enable: false }, { enable: true, protocol: "usenet" }]) {
    Object.assign(extra, change);
    assert.equal((await look("radarr-qbittorrent")).status, "ok");
  }

  // Your own link goes first. The button makes that one, and it leaves the other alone.
  Object.assign(extra, { enable: true, protocol: "torrent" });
  world.setup.radarr.links = [extra];
  assert.equal((await look("radarr-qbittorrent")).button, "Connect them");
  assert.equal((await press("radarr-qbittorrent")).wrong, "Radarr can also download with Transmission.");
  assert.deepEqual(world.setup.radarr.links.map((one) => [one.implementation, one.enable]), [["Transmission", true], ["QBittorrent", true]]);
});

test("the full drive is the one with your OneDrive on it: you can keep everything", async () => {
  const lastOf = (address, ...paths) => {
    const all = paths.map((path) => ({ path, freeSpace: 3 * GB }));
    return nearlyFull({ type: "radarr", address }, all[0], all).steps.at(-1);
  };
  const mine = "C:\\Users\\you\\OneDrive\\Movies";
  assert.match(lastOf("http://127.0.0.1:7878", mine), /^If that's not enough, in File Explorer, right-click .* click Free up space\. It stays in OneDrive/);
  assert.match(lastOf("http://192.168.1.20:7878", mine), /^In File Explorer, right-click/);
  assert.match(lastOf("http://127.0.0.1:7878", "C:\\data\\media\\movies"), /^If that's not enough, open Library and pick Largest/);
  assert.match(lastOf("http://127.0.0.1:7878", "D:\\movies"), /^Open Library and pick Largest/);
});

test("Windows sets its clock back by hours: the main page doesn't wait that long to look again", async (t) => {
  const { world, ask } = await startGood(t);
  world.freeSpace = 5.5 * GB;
  assert.equal((await titles(ask)).length, 1);
  world.freeSpace = 200 * GB;
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() - 5 * 60 * 60_000 });
  assert.deepEqual(await titles(ask), []);
});

test("a drive that isn't plugged in is a red note as well. A closed app gets no question about it", async (t) => {
  const { world, ask } = await startGood(t);
  world.gone = "C:\\data\\media\\tv";
  await titles(ask); // gone once can be a drive that's asleep. So it looks twice
  assert.deepEqual(await titles(ask), ["Sonarr can't open C:\\data\\media\\tv"]);
  world.moods.sonarr = "closed";
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 61_000 });
  assert.deepEqual(await titles(ask), ["Sonarr doesn't answer"]);
});

test("a drive that's asleep needs a moment to wake up: no red note about that", async (t) => {
  const { world, ask } = await startGood(t);
  world.gone = "C:\\data\\media\\tv";
  assert.deepEqual(await titles(ask), []);
  delete world.gone; // awake
  assert.deepEqual(await titles(ask), []);
});

test("a library in the folder of another library stays empty. Say so, without a button that can't help", async (t) => {
  const { world, look } = await startGood(t);
  world.setup.jellyfin.folders = ["C:\\data\\media", "C:\\data\\media\\tv"];
  const found = await look("library");
  assert.match(found.why, /inside C:\\data\\media,/);
  assert.equal(found.button, undefined);
  assert.ok(found.steps.length);

  // A name that starts the same isn't inside. That one was empty, and then looking again does help.
  Object.assign(world.setup.jellyfin, { folders: ["C:\\data\\tv", "C:\\data\\tv2"], skipped: ["C:\\data\\tv2"] });
  assert.equal((await look("library")).button, "Scan again");

  // A whole drive ends with a slash already.
  Object.assign(world.setup.jellyfin, { folders: ["D:\\", "D:\\tv"], skipped: ["D:\\tv"] });
  assert.equal((await look("library")).button, undefined);

  // Both in the same library? Then Jellyfin finds what's in there anyway, so nothing is wrong.
  Object.assign(world.setup.jellyfin, { folders: [["D:\\movies", "D:\\movies\\kids"], "D:\\tv"], skipped: [] });
  assert.equal((await look("library")).status, "ok");
});

test("couldn't look? Then it's never ok", async (t) => {
  const { world, look } = await startGood(t);
  for (const mood of ["starting", "rubbish"]) {
    world.moods.radarr = mood;
    assert.equal((await look("login-radarr")).status, "unknown", mood);
  }
});

test("one check that trips doesn't take the others along", async (t) => {
  const { world, ask } = await startGood(t);
  t.mock.method(console, "error", () => {}); // that's where it says what happened
  world.setup.sonarr.sizes = null;
  const { number, answer } = await ask("/api/checkup", {});
  assert.equal(number, 200);
  assert.deepEqual(answer.filter((one) => one.status !== "ok").map((one) => one.id), ["sizes-sonarr"]);
});

test("smaller limits than ours are fine too", async (t) => {
  const { world, look } = await startGood(t);
  world.setup.radarr.sizes[1].maxSize = 20;
  assert.equal((await look("sizes-radarr")).status, "ok");
  world.setup.radarr.sizes[1].maxSize = 0; // that's no limit at all
  assert.equal((await look("sizes-radarr")).status, "problem");
});

test("no limits? Then a movie counts as a giant file, and it says which button fixes that", async (t) => {
  const { ask, world, press } = await startGood(t);
  movie(world, "Nosferatu").minutes = 600; // so long that it only fits with limits
  const old = put(world, movie(world, "Metropolis"), { wanted: true, minutes: 600 });
  const add = () => ask("/api/add", { kind: "movie", number: 653 });
  const look = () => ask("/api/look", { kind: "movie", number: 19 });
  world.setup.radarr.profiles[1].items[2].allowed = true; // Remux
  for (const { number, answer } of [await add(), await look()]) {
    assert.equal(number, 400);
    assert.match(answer.error, /^Radarr may download up to 206 GB for this, and that would fill your drive\. On your PC, open Setup and click Set limits\. Then try again\.$/);
  }
  assert.equal(world.list.length, 1);
  assert.equal(old.times, undefined, "nobody started looking");
  world.freeSpace = 0; // nearly full too? Pressing a button is less work than making room, so that one goes first
  assert.match((await add()).answer.error, /fill your drive\. .* click Set limits/);
  world.freeSpace = 200 * GB;

  await press("sizes-radarr");
  assert.equal((await add()).number, 200);
  assert.equal((await look()).number, 200);
});

test("a limit that's too high counts too, and the show is off the list again", async (t) => {
  for (const isFive of [false, true]) { // Sonarr 5 keeps its limits in the profile
    const { ask, world, press } = await startGood(t);
    world.setup.sonarr.isFive = isFive;
    for (const size of world.setup.sonarr.sizes.slice(0, 4)) size.maxSize = 155; // a new Sonarr lets this in
    const add = () => ask("/api/add", { kind: "show", number: 76479, seasons: [1, 2, 3] });
    assert.match((await add()).answer.error, /^Sonarr may download up to 360 GB for this.* click Set limits\. Then try again/);
    assert.equal(world.list.length, 0);
    await press("sizes-sonarr");
    assert.equal((await add()).number, 200);
  }
});

test("a movie with another profile: Set limits leaves that one alone, so it says what does help", async (t) => {
  const { ask, world, look } = await startGood(t);
  const mine = put(world, movie(world, "Nosferatu"), { wanted: true, minutes: 600, profile: 1 });
  const again = async () => (await ask("/api/look", { kind: "movie", number: 653 })).answer.error;
  assert.equal((await look("sizes-radarr")).status, "ok");
  assert.match(await again(), /up to 206 GB .* The quality profile Any allows that\. In Radarr, open this movie and click Edit\. At Quality Profile, pick HD-1080p, and click Save\. Then try again\.$/);
  world.setup.radarr.profiles[0].items[0].quality.name = "Remux-2160p"; // a 4K disc
  assert.match(await again(), /up to 411 GB/);
  world.freeSpace = 0; // that's not the same as "nobody knows"
  assert.match(await again(), /up to 411 GB for this, and that would fill your drive/);
  world.freeSpace = 1000 * GB;
  assert.equal(await again(), undefined);
  assert.equal(mine.times, 1);

  mine.folder = "E:\\movies"; // not on Radarr's list, so nobody knows how much is free there
  assert.equal(await again(), undefined); // with limits on, that's fine
  world.setup.radarr.sizes[0].maxSize = null;
  assert.match(await again(), /^Radarr may download up to 411 GB for this\. On your PC, .* click Set limits/); // and not a word about how much is left

  world.setup.radarr.sizes[0].maxSize = 42;
  world.setup.radarr.profiles = [{ id: 1, name: "Ultra-HD", items: [{ quality: { name: "WEBDL-2160p" }, allowed: true }] }]; // there's no better one
  mine.folder = undefined;
  world.freeSpace = 60 * GB;
  assert.match(await again(), /In Radarr, open Settings > Profiles and click Ultra-HD\. Uncheck everything that doesn't say 1080p/);
});

test("an update that's waiting isn't a problem", async (t) => {
  const { world, look } = await startGood(t);
  world.setup.radarr.complaints.push({ source: "UpdateCheck", message: "New update is available" });
  assert.equal((await look("complaints-radarr")).status, "ok");
});

test("an app's own words can have a key in them. We cut it out", async (t) => {
  const { world, look } = await startGood(t);
  world.setup.radarr.complaints.push({ source: "New", message: "No answer at http://x/1/api?t=caps&apikey=abc123 [401]" });
  assert.match((await look("complaints-radarr")).why, /apikey=\.\.\. \[401\]/);
});

test("Radarr closed: everything about it is unknown, and nothing is called ok", async (t) => {
  const { world, ask } = await startGood(t);
  world.moods.radarr = "closed";
  const { answer } = await ask("/api/checkup", {});
  const about = answer.filter((one) => /radarr/i.test(one.id));
  assert.equal(about.length, 7);
  for (const one of about) assert.equal(one.status, "unknown", one.id);
  assert.match(about[0].why, /Radarr doesn't answer/);
});

test("the key stopped working: that's unknown too", async (t) => {
  const { ask } = await startAll(t, { key: "an-old-key" });
  const { answer } = await ask("/api/checkup", {});
  for (const id of ["sizes-radarr", "vpn"]) {
    const check = answer.find((one) => one.id === id);
    assert.equal(check.status, "unknown", id);
    assert.match(check.why, /doesn't accept the saved key/, id);
  }
});

test("a fix that doesn't work changes nothing, and says why", async (t) => {
  const { world, ask } = await startGood(t);
  world.setup.radarr.links = [];
  world.moods.qbittorrent = "closed";
  const { number, answer } = await ask("/api/fix", { id: "radarr-qbittorrent" });
  assert.equal(number, 400);
  assert.match(answer.error, /Unable to connect to qbittorrent/);
  assert.deepEqual(world.setup.radarr.links, []);

  // It's open again, and two windows press that button at the same moment. Both hear that it's fine, and it's one link.
  delete world.moods.qbittorrent;
  const both = await Promise.all([1, 2].map(() => ask("/api/fix", { id: "radarr-qbittorrent" })));
  assert.deepEqual(both.map((one) => one.answer.status), ["ok", "ok"]);
  assert.equal(world.setup.radarr.links.length, 1);
});

test("only things with a button can be fixed", async (t) => {
  const { ask } = await startGood(t);
  assert.equal((await ask("/api/fix", { id: "login-radarr" })).number, 404);
  assert.equal((await ask("/api/fix", { id: "something else" })).number, 404);
});

test("Radarr still uses your old qBittorrent, next to the one in the VPN box: you hear about it, and no button touches it", async (t) => {
  const { ask, look, world } = await startGood(t);
  const [good] = world.setup.radarr.links;
  const old = { ...good, id: 9, name: "qbittorrent", fields: good.fields.map((box) => (box.name === "port" ? { ...box, value: 8080 } : box)) };
  world.setup.radarr.links = [good, old];
  const card = await look("radarr-qbittorrent");
  assert.equal(card.wrong, "Radarr uses another qBittorrent, at 127.0.0.1:8080.");
  assert.match(card.steps[0], /Download Clients in Radarr and click qbittorrent\. Uncheck Enable/);
  assert.equal(card.button, undefined); // which one is right? Only you know

  // You switched it off, and nobody made a link to the right one yet. The button does that, and the old one stays off.
  const off = { ...old, enable: false };
  world.setup.radarr.links = [off];
  assert.equal((await look("radarr-qbittorrent")).button, "Connect them");
  assert.equal((await ask("/api/fix", { id: "radarr-qbittorrent" })).answer.status, "ok");
  const [same, made] = world.setup.radarr.links;
  assert.deepEqual(same, off);
  assert.equal(made.name, `qBittorrent ${new URL(world.addresses.qbittorrent).port}`); // for Radarr, those two are the same name

  // The other one can be on another PC too. On, next to yours: you hear about it. Switched off: it stays off.
  const away = { ...good, id: 9, name: "NAS", fields: good.fields.map((box) => (box.name === "host" ? { ...box, value: "192.168.1.50" } : box)) };
  world.setup.radarr.links = [good, away];
  assert.match((await look("radarr-qbittorrent")).wrong, /another qBittorrent, at 192\.168\.1\.50/);
  const awayOff = { ...away, enable: false };
  world.setup.radarr.links = [awayOff];
  assert.equal((await ask("/api/fix", { id: "radarr-qbittorrent" })).answer.status, "ok");
  assert.deepEqual(world.setup.radarr.links[0], awayOff);
  assert.equal(world.setup.radarr.links.length, 2);
});

test("the box doesn't answer: the check-up doesn't send you to a qBittorrent on your PC, because that one isn't in the box", async (t) => {
  const { ask, world } = await startAll(t, { box: makeBox() });
  world.moods.qbittorrent = "closed";
  const { why } = (await ask("/api/checkup", {})).answer.find((one) => one.id === "radarr-qbittorrent");
  assert.equal(why, "qBittorrent doesn't answer. Open Docker Desktop and give it a minute.");
});

test("a second Radarr, for 4K: the button leaves that one alone, and the check-up looks at yours", async (t) => {
  const { look, press, world } = await startGood(t);
  const good = world.setup.prowlarr.links.find((one) => one.implementation === "Radarr");
  // The other one is closed. And it's the first on the list.
  const other = { ...good, id: 9, name: "Radarr 4K", fields: good.fields.map((box) => (box.name === "baseUrl" ? { ...box, value: "http://localhost:7879" } : box)) };
  world.setup.prowlarr.links = [other, good];
  assert.equal((await look("prowlarr-radarr")).status, "ok");

  world.setup.prowlarr.links = [other]; // yours was never connected
  assert.match((await look("prowlarr-radarr")).why, /They aren't connected yet/);
  assert.equal((await press("prowlarr-radarr")).status, "ok");
  assert.deepEqual(world.setup.prowlarr.links[0], other);
  assert.equal(world.setup.prowlarr.links.length, 2);

  // There's no http:// in front, so nobody can tell where it goes. Then it's yours, and the button repairs it.
  good.fields.find((box) => box.name === "baseUrl").value = "127.0.0.1:7878";
  world.setup.prowlarr.links = [good];
  assert.equal((await look("prowlarr-radarr")).button, "Connect them");
  assert.equal((await press("prowlarr-radarr")).status, "ok");
  assert.equal(world.setup.prowlarr.links.length, 1);
});

test("a second Radarr on another PC, and that one is closed: yours works, and no button touches the other", async (t) => {
  const { look, press, world } = await startGood(t);
  const good = world.setup.prowlarr.links.find((one) => one.implementation === "Radarr");
  const away = good.fields.map((box) => (box.name === "baseUrl" ? { ...box, value: "http://192.168.1.50:7878" } : { ...box }));
  const other = { ...good, id: 9, name: "4K Radarr", fields: away }; // Prowlarr sorts them by name, so this one comes first
  world.setup.prowlarr.links = [other, good];
  assert.equal((await look("prowlarr-radarr")).status, "ok");

  keyOf(good).value = "an old key"; // now it's yours that doesn't work
  assert.equal((await press("prowlarr-radarr")).status, "ok");
  assert.deepEqual(world.setup.prowlarr.links[0], other);
  assert.equal(keyOf(world.setup.prowlarr.links[1]).value, "pretend-key");
});

test("no key for qBittorrent or Jellyfin yet: it says what it couldn't look at", async (t) => {
  for (const [without, name, skipped] of [["qbittorrent", "qBittorrent", ["vpn", "drives"]], ["jellyfin", "Jellyfin", ["library"]]]) {
    const { ask } = await startAll(t, { without });
    const { answer } = await ask("/api/checkup", {});
    const about = answer.filter((one) => one.why?.includes(`${name} isn't connected`));
    assert.deepEqual(about.map((one) => one.id).filter((id) => id !== "risky"), skipped);
    for (const one of about) assert.equal(one.status, "unknown", one.id);
  }
});

test("don't you have Prowlarr? Then Radarr's own list is the only one that says there's nowhere to search", async (t) => {
  const { ask, world } = await startAll(t, { without: "prowlarr" });
  connectAll(world);
  world.setup.radarr.sites = [];
  world.setup.radarr.complaints = [{ source: "IndexerRssCheck", message: "No indexers" }, { source: "IndexerSearchCheck", message: "No indexers" }];
  const card = (await ask("/api/checkup", {})).answer.find((one) => one.id === "complaints-radarr");
  assert.equal(card.wrong, "Radarr has no sites to search.");
  assert.match(card.steps[0], /in Radarr under Settings > Indexers/);
});

test("some search sites don't answer: that can wait. When it's all of them, it can't", async (t) => {
  const { look, world } = await startGood(t);
  const card = async (type) => {
    world.setup.radarr.complaints = [{ source: "IndexerStatusCheck", type, message: "Indexers unavailable" }];
    const { later, wrong } = await look("complaints-radarr");
    return [later, wrong];
  };
  assert.deepEqual(await card("warning"), [true, "Some search sites don't answer Radarr."]);
  assert.deepEqual(await card("error"), [false, "None of your search sites answer Radarr."]);
});

test("one slow search site, and a real problem too: the real one is on the card, whatever the order", async (t) => {
  const { look, world } = await startGood(t);
  const slow = { source: "IndexerStatusCheck", type: "warning", message: "Indexers unavailable" };
  const known = { source: "RemotePathMappingCheck", type: "error", message: "Radarr cannot see this directory" };
  const unknown = { source: "New", type: "error", message: "The moon is in the way" };
  for (const list of [[slow, known], [known, slow], [slow, unknown], [slow, unknown, known]]) {
    world.setup.radarr.complaints = list;
    const card = await look("complaints-radarr");
    assert.equal(card.later, false);
    assert.match(card.wrong, list.includes(known) ? /can't see the folder/ : /reports a problem/);
  }
});

test("no qBittorrent in Couchstack, and Radarr can't download: its own list says so", async (t) => {
  const { ask, world } = await startAll(t, { without: "qbittorrent" });
  world.setup.radarr.complaints = [{ source: "DownloadClientCheck", message: "No download client is available" }];
  const card = (await ask("/api/checkup", {})).answer.find((one) => one.id === "complaints-radarr");
  assert.equal(card.wrong, "Radarr can't download anything.");
  // And a movie that's coming in goes on. You only don't see how far it is.
  const asked = put(world, movie(world, "Nosferatu"), { stage: "downloading", percent: 40 });
  const row = async () => (await ask("/api/status")).answer.asked[0];
  const { words, state } = await row();
  assert.match(words, /^Sent to qBittorrent\. .* connect qBittorrent on your PC/);
  assert.equal(state, "waiting");
  asked.said = "Not enough free space"; // Radarr knows what's wrong, so then you see that
  assert.deepEqual([(await row()).words, (await row()).state], ["Your drive is full. Free up space and it'll continue.", "stuck"]);
});

test("Radarr asks everybody for a login, except this PC: that's fine", async (t) => {
  const { look, world } = await startGood(t);
  world.setup.radarr.login = false;
  assert.equal((await look("login-radarr")).status, "problem");
  world.setup.radarr.loginFor = "disabledForLocalhost";
  assert.equal((await look("login-radarr")).status, "ok");
  world.setup.radarr.loginFor = "disabledForLocalAddresses"; // your whole Wi-Fi
  assert.equal((await look("login-radarr")).status, "problem");
});

test("you don't use Sonarr? Then it's not in the check-up, and searching still works", async (t) => {
  const { ask } = await startAll(t, { without: "sonarr" });
  const { answer } = await ask("/api/checkup", {});
  assert.deepEqual(answer.filter((one) => /sonarr/i.test(one.id + one.name)), []);
  assert.equal((await ask("/api/search?q=nosferatu")).answer.found.length, 1);
  const { problems } = (await ask("/api/search?q=phantom empire")).answer; // that's a show, and nobody looked for those
  assert.match(problems[0], /^No movie with that name\. To search for shows too, connect Sonarr/);
  assert.equal((await ask("/api/status")).answer.lights.length, 5);
});

// Movies in OneDrive, where Jellyfin looks too. The folder for new ones isn't there yet.
const [cloud, home] = ["C:\\Users\\YOU\\OneDrive\\Movies", "C:\\data\\media\\movies"];
function putInCloud({ setup, onDisk }) {
  setup.radarr.folders = [cloud];
  setup.jellyfin.folders[0] = cloud;
  onDisk.length = 0;
}

test("your movies are in OneDrive: one press gives new ones another folder, and nothing moves", async (t) => {
  const { world, look, press } = await startGood(t);
  putInCloud(world);
  const card = await look("folder-radarr");
  assert.equal(card.later, true); // the page puts it under "These can wait"
  assert.match(card.says, /^New movies go to C:\\data\\media\\movies\. The ones you have stay in OneDrive\.$/);
  for (const time of ["once", "twice"]) assert.equal((await press("folder-radarr")).status, "ok", time);
  assert.deepEqual(world.setup.radarr.folders, [cloud, home]);
  assert.deepEqual(world.setup.jellyfin.folders[0], [cloud, home]);
  assert.equal((await look("library")).status, "ok");
  world.setup.radarr.folders = []; // you took them off in the meantime
  assert.match((await press("folder-radarr")).wrong, /Radarr has no folder/);
});

test("OneDrive folders on two drives: the new one goes where there's room, or Add would say no from then on", async (t) => {
  const { world, press } = await startGood(t);
  putInCloud(world);
  const second = "D:\\OneDrive\\Movies";
  world.setup.radarr.folders = [cloud, second];
  world.freeIn[cloud] = 22 * GB;
  assert.equal((await press("folder-radarr")).status, "ok");
  assert.deepEqual(world.setup.radarr.folders, [cloud, second, "D:\\data\\media\\movies"]);
});

test("that button stops halfway: new movies still go where Jellyfin looks, and the next press does the rest", async (t) => {
  const { world, press } = await startGood(t);
  putInCloud(world);
  world.moods.jellyfin = "closed";
  assert.match((await press("folder-radarr")).error, /Jellyfin/);
  assert.deepEqual(world.setup.radarr.folders, [cloud]);

  world.moods.jellyfin = undefined;
  world.setup.jellyfin.folders[0] = ["c:\\Users\\you\\OneDrive\\", "C:\\Data\\media"]; // you added the folder around it yourself
  const before = structuredClone(world.setup.jellyfin.folders);
  assert.equal((await press("folder-radarr")).status, "ok");
  assert.deepEqual(world.setup.radarr.folders, [cloud, home]);
  assert.deepEqual(world.setup.jellyfin.folders, before);
});

test("no library in Jellyfin has your movies: it asks you to pick one, and Radarr stays the way it is", async (t) => {
  const { world, press } = await startGood(t);
  putInCloud(world);
  world.setup.jellyfin.folders = ["C:\\Users\\YOU\\OneDrive\\Movie"]; // that looks a lot like it, and it's another folder
  assert.match((await press("folder-radarr")).error, /Jellyfin doesn't look in C:\\Users.*the one with your movies.*add C:\\data\\media\\movies/);
  assert.deepEqual(world.setup.radarr.folders, [cloud]);
});

test("Windows doesn't let us make that folder: it says so, and nothing has changed", async (t) => {
  const { world, pc, press } = await startGood(t);
  putInCloud(world);
  t.mock.method(console, "error", () => {}); // the real reason goes to the log
  t.mock.method(pc, "makeFolder", async () => { throw new Error("EPERM"); });
  assert.match((await press("folder-radarr")).error, /^Couldn't make C:\\data\\media\\movies\./);
  assert.deepEqual([world.setup.radarr.folders, world.setup.jellyfin.folders[0]], [[cloud], cloud]);
});

test("Jellyfin isn't connected, or it's on another PC: no button, and the first step says what to do", async (t) => {
  const { ask, world, apps } = await startAll(t, { without: "jellyfin" });
  world.setup.radarr.folders = [cloud];
  const card = (await ask("/api/checkup", {})).answer.find((one) => one.id === "folder-radarr");
  assert.equal(card.button, undefined);
  assert.equal(card.address, "setup.html");
  assert.match(card.steps[0], /connect Jellyfin/);

  const radarr = { ...apps.find((app) => app.type === "radarr"), key: "pretend-key" };
  const other = await folders[0].look({ radarr, jellyfin: { address: "http://192.168.1.20:8096" } });
  assert.equal(other.button, undefined);
  assert.match(other.steps[0], /^On the PC with Radarr, make a folder outside OneDrive/);
});

test("some things can wait: searching and downloading go on without them", async (t) => {
  const { world, ask } = await startGood(t);
  const { radarr, sonarr } = world.setup;
  radarr.login = false;
  radarr.sizes[2].maxSize = 400;
  sonarr.folders = ["C:\\Users\\YOU\\OneDrive\\TV"];
  sonarr.names.seriesFolderFormat = "{Series Title}";
  world.network.save_path = "D:\\downloads";
  const wrong = (await ask("/api/checkup", {})).answer.filter((one) => one.status === "problem");
  assert.deepEqual(wrong.filter((one) => one.later).map((one) => one.id), ["folder-sonarr", "drives", "names"]);
  assert.deepEqual(wrong.filter((one) => !one.later).map((one) => one.id), ["login-radarr", "sizes-radarr"]);
  assert.match(wrong.find((one) => one.id === "folder-sonarr").says, /stay in OneDrive\.$/);

  radarr.folders = ["D:\\movies"]; // now your movies and your shows are on two drives
  assert.equal((await ask("/api/checkup", {})).answer.find((one) => one.id === "drives").later, true);
});

test("the button makes a real folder, and it isn't empty, because Jellyfin skips an empty one", async (t) => {
  const { folder } = await startAll(t, { fresh: true });
  const made = path.join(folder, "data", "media", "movies");
  for (const time of ["once", "twice"]) assert.equal(await thisPC.makeFolder(made), undefined, time);
  assert.deepEqual(await readdir(made), [".ready"]);
});

// What the real Prowlarr 3.2.1 writes down when Radarr says no.
const noResults = "No Results in configured categories. See FAQ Entry: Prowlarr will not sync X Indexer to App: HTTP request failed: [400:BadRequest]";
const invalid = "Invalid Request: HTTP request failed: [400:BadRequest] [POST] at [http://radarr:7878/api/v3/indexer?forceSave=true]";

test("your only site has no movies: it says so, and doesn't send you to a button that can't help", async (t) => {
  const { look, press, world } = await startGood(t);
  world.setup.prowlarr.refused = { radarr: noResults };
  world.setup.radarr.sites = [];
  const before = await look("sites");
  assert.deepEqual([before.wrong, before.button], ["Radarr can't search anywhere.", "Sync sites"]);

  const after = await press("sites");
  assert.equal(after.wrong, "None of your search sites has movies.");
  assert.equal(after.why, "Your shows work already.");
  assert.deepEqual([after.button, after.tip, after.app], [undefined, after.why, "Prowlarr"]);
  assert.equal(after.todo, "Now add a site with movies");
  assert.match(after.steps[0], /Pick a site that has movies/);
  assert.doesNotMatch(JSON.stringify(after), /pretend-key/);
});

test("a site that says it only has shows: no need to try it first", async (t) => {
  const { look, world } = await startGood(t);
  world.setup.radarr.sites = [];
  world.setup.prowlarr.sites = [{ enable: true, capabilities: { categories: [{ id: 5000 }, { id: 5040 }] } }];
  assert.equal((await look("sites")).wrong, "None of your search sites has movies.");
  world.setup.prowlarr.sites[0].capabilities.categories.push({ id: 2000 });
  assert.equal((await look("sites")).wrong, "Radarr can't search anywhere.");
});

test("your sites don't answer: that's another problem, with a button to try again", async (t) => {
  const { press, world } = await startGood(t);
  world.setup.prowlarr.refused = { radarr: noResults, sonarr: invalid };
  Object.assign(world.setup.radarr, { sites: [] });
  Object.assign(world.setup.sonarr, { sites: [] });
  const card = await press("sites");
  assert.deepEqual([card.wrong, card.button, card.tip], ["Your search sites don't answer Radarr or Sonarr.", "Try again", undefined]);
  delete world.setup.prowlarr.refused;
  assert.equal((await press("sites")).status, "ok");
});

test("yesterday a site was down, and today's has no movies: only today counts", async (t) => {
  const { look, world } = await startGood(t);
  world.setup.radarr.sites = [];
  const line = (message, minutes) => ({ time: new Date(Date.now() - minutes * 60_000).toISOString(), logger: "RadarrV3Proxy", message });
  world.setup.prowlarr.log = [line(noResults, 0), line(noResults, 0.05), line(invalid, 1)];
  assert.equal((await look("sites")).wrong, "None of your search sites has movies.");
  world.setup.prowlarr.log = [line(noResults, 0), line(invalid, 0.05)];
  assert.equal((await look("sites")).wrong, "Your search sites don't answer Radarr.");
});
