import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { startFakes } from "../fakes/all.js";
import { makeWorld } from "../fakes/world.js";
import { allowsRemux, dropRemux, limitSizes, putYearInNames } from "../server/limits.js";
import { connect, links, whatsWrong } from "../server/links.js";
import { setUpJellyfin } from "../setup/jellyfin.js";

// Five pretend apps, and the list of them the way the rest of the code wants it.
async function startStack(t) {
  const world = makeWorld();
  const { servers, apps } = await startFakes(world, { anyPort: true });
  t.after(() => servers.forEach((server) => server.close()));
  const stack = Object.fromEntries(apps.map((app) => [app.type, { ...app, key: "pretend-key" }]));
  return { world, stack };
}

test("five empty apps get six links, and they all work", async (t) => {
  const { stack, world } = await startStack(t);
  for (const link of links) assert.equal(await connect(stack, link), "added");
  for (const link of links) assert.equal(await whatsWrong(stack, link), null);
  assert.equal(world.setup.prowlarr.links.length, 2);
});

test("a second time there's nothing to do, and nothing is there twice", async (t) => {
  const { stack, world } = await startStack(t);
  for (const link of links) await connect(stack, link);
  for (const link of links) assert.equal(await connect(stack, link), "already there");
  assert.equal(world.setup.radarr.links.length, 2);
});

test("the checkmarks the app's own page sets for you are on", async (t) => {
  const { stack, world } = await startStack(t);
  for (const link of links) await connect(stack, link);
  const [downloads, announcements] = world.setup.radarr.links;
  assert.equal(downloads.enable, true);
  assert.equal(announcements.onDownload, true);
  assert.equal(announcements.onUpgrade, true);
});

test("a link that doesn't work is never saved, and you hear why", async (t) => {
  const { stack, world } = await startStack(t);
  stack.qbittorrent.key = "wrong";
  await assert.rejects(connect(stack, links[0]), { message: "Authentication Failure" });
  stack.qbittorrent.inside = "http://localhost:8080"; // right for you, wrong for a container
  await assert.rejects(connect(stack, links[0]), { message: /Connection refused \(localhost:8080\)/ });
  assert.deepEqual(world.setup.radarr.links, []);
});

test("a Sonarr from a year ago has no box for qBittorrent's key: it says to update, and saves nothing", async (t) => {
  const { stack, world } = await startStack(t);
  world.setup.sonarr.isOld = true;
  await assert.rejects(connect(stack, links[1]), { message: /Sonarr is too old to use that key.*System > Updates/ });
  assert.deepEqual(world.setup.sonarr.links, []);
});

test("an address without a number, or with a word behind it, ends up in the right boxes", async (t) => {
  const { stack, world } = await startStack(t);
  // How you write it, and how it looks when Radarr puts its boxes together again. The same place both times.
  const places = { "https://tv.home/jellyfin": "https://tv.home:443/jellyfin", "http://tv.home": "http://tv.home:80" };
  for (const [address, fromBoxes] of Object.entries(places)) {
    stack.jellyfin.address = address;
    world.addresses.jellyfin = fromBoxes;
    await connect(stack, links[4]);
    assert.equal(await whatsWrong(stack, links[4]), null);
  }
});

test("a link that breaks later is found, and connecting again repairs it", async (t) => {
  const { stack, world } = await startStack(t);
  await connect(stack, links[0]);
  world.setup.radarr.links[0].fields.find((box) => box.name === "apiKey").value = "an old key";
  assert.equal(await whatsWrong(stack, links[0]), "Radarr says: Authentication Failure");
  assert.equal(await connect(stack, links[0]), "changed");
  assert.equal(await whatsWrong(stack, links[0]), null);
  assert.equal(world.setup.radarr.links.length, 1);
});

test("a link you made by hand, with a name and a password: the button repairs that one too", async (t) => {
  const { stack, world } = await startStack(t);
  await connect(stack, links[0]);
  const byHand = (password, enable) => {
    const [link] = world.setup.radarr.links;
    const boxes = { apiKey: "", username: "me", password };
    link.enable = enable;
    for (const box of link.fields) box.value = boxes[box.name] ?? box.value;
  };
  byHand("pretend-password", false); // only switched off
  assert.equal(await connect(stack, links[0]), "changed");
  assert.equal(await whatsWrong(stack, links[0]), null);

  byHand("an old password", true);
  world.setup.radarr.links[0].fields.find((box) => box.name === "category").value = ""; // Radarr has a tip about that
  assert.equal(await connect(stack, links[0]), "changed");
  assert.equal(await whatsWrong(stack, links[0]), null);
  world.network.max_ratio_act = 1; // and it doesn't like this one. The link works
  assert.equal(await whatsWrong(stack, links[0]), null);
});

test("in Radarr with another language, or with a tip about something else, a link that works is still fine", async (t) => {
  const { stack, world } = await startStack(t);
  await connect(stack, links[0]);
  const [link] = world.setup.radarr.links;
  link.fields.find((box) => box.name === "category").value = ""; // the pretend Radarr says this one in German
  assert.equal(await whatsWrong(stack, links[0]), null);
  link.fields.find((box) => box.name === "category").value = "movies";
  link.fields.push({ name: "recentMoviePriority", value: 1 }); // new movies first, and qBittorrent has no queue
  assert.equal(await whatsWrong(stack, links[0]), null);
  link.fields.find((box) => box.name === "apiKey").value = "an old key"; // and this is still broken
  assert.equal(await whatsWrong(stack, links[0]), "Radarr says: Authentication Failure");
});

test("qBittorrent throws downloads away at the limit: the button still makes a new link", async (t) => {
  const { stack, world } = await startStack(t);
  world.network.max_ratio_act = 1;
  assert.equal(await connect(stack, links[0]), "added");
  assert.equal(world.setup.radarr.links[0].enable, true);
  assert.equal(await whatsWrong(stack, links[0]), null);
});

test("Send Notifications is on, and Jellyfin can't do that: the button switches it off", async (t) => {
  const { stack, world } = await startStack(t);
  await connect(stack, links[4]);
  world.setup.radarr.links[0].fields.find((box) => box.name === "notify").value = true;
  assert.match(await whatsWrong(stack, links[4]), /Unable to send notification/);
  assert.equal(await connect(stack, links[4]), "changed");
  assert.equal(await whatsWrong(stack, links[4]), null);
});

test("a link that's missing or switched off isn't called fine", async (t) => {
  const { stack, world } = await startStack(t);
  assert.equal(await whatsWrong(stack, links[4]), "They aren't connected yet.");
  await connect(stack, links[4]);
  world.setup.radarr.links[0].onDownload = false;
  assert.equal(await whatsWrong(stack, links[4]), "The link isn't fully switched on in Radarr.");

  await connect(stack, links[2]);
  world.setup.prowlarr.links[0].syncLevel = "disabled"; // that's how Prowlarr says it
  assert.equal(await whatsWrong(stack, links[2]), "The link isn't fully switched on in Prowlarr.");
  assert.equal(await connect(stack, links[2]), "changed");
  assert.equal(world.setup.prowlarr.links[0].syncLevel, "fullSync");

  // Without Update Library, Radarr tells Jellyfin nothing. And its test is green.
  assert.equal(await connect(stack, links[4]), "changed");
  const updateLibrary = () => world.setup.radarr.links[0].fields.find((box) => box.name === "updateLibrary");
  updateLibrary().value = false;
  assert.equal(await whatsWrong(stack, links[4]), "The link isn't fully switched on in Radarr.");
  assert.equal(await connect(stack, links[4]), "changed");
  assert.equal(updateLibrary().value, true);
});

test("an old link that's off, next to one that works: the one that works counts", async (t) => {
  const { stack, world } = await startStack(t);
  await connect(stack, links[0]);
  const [good] = world.setup.radarr.links;
  world.setup.radarr.links = [{ ...good, id: 9, enable: false }, good];
  assert.equal(await whatsWrong(stack, links[0]), null);
});

test("sizes, whole discs and years are put right once", async (t) => {
  const { stack, world } = await startStack(t);
  const { radarr, sonarr } = world.setup;
  radarr.sizes[1].maxSize = 100;
  radarr.sizes[4].maxSize = 400; // 4K, none of our business
  radarr.profiles[1].items = [[3, "Bluray-1080p"], [9, "Remux-1080p"]].map(([id, name]) => ({ quality: { id, name }, allowed: true }));
  radarr.profiles[1].cutoff = 9; // go on until it's a Remux
  sonarr.names.seriesFolderFormat = "{Series Title}";

  assert.equal(await limitSizes(stack.radarr), "changed");
  assert.equal(await dropRemux(stack.radarr), "changed");
  assert.equal(await putYearInNames(stack.sonarr), "changed");
  assert.deepEqual(radarr.sizes.map((one) => one.maxSize), [42, 42, 42, 42, 400]);
  assert.equal(await allowsRemux(stack.radarr), false);
  assert.equal(radarr.profiles[1].cutoff, 3);
  assert.equal(sonarr.names.seriesFolderFormat, "{Series TitleYear}");

  assert.equal(await limitSizes(stack.radarr), "already there");
  assert.equal(await dropRemux(stack.radarr), "already there");
  assert.equal(await putYearInNames(stack.sonarr), "already there");

  // Somebody can have a folder for every letter. That stays.
  sonarr.names.seriesFolderFormat = "{Series TitleFirstCharacter}/{Series TitleThe}";
  assert.equal(await putYearInNames(stack.sonarr), "changed");
  assert.equal(sonarr.names.seriesFolderFormat, "{Series TitleFirstCharacter}/{Series TitleTheYear}");

  // Small letters, capitals, or a name that's cut off at 30: those stay too.
  const others = { "{series title}": "{series titleyear}", "{SERIES TITLE}": "{SERIES TITLEYEAR}", "{Series Title:30}": "{Series TitleYear:30}" };
  for (const [before, after] of Object.entries(others)) {
    sonarr.names.seriesFolderFormat = before;
    assert.equal(await putYearInNames(stack.sonarr), "changed");
    assert.equal(sonarr.names.seriesFolderFormat, after);
  }
});

test("you like them smaller than we do: that stays, and only the top comes down", async (t) => {
  const { stack, world } = await startStack(t);
  const { radarr } = world.setup;
  Object.assign(radarr.sizes[1], { minSize: 3, preferredSize: 10, maxSize: 60 });
  Object.assign(radarr.sizes[2], { minSize: 0, preferredSize: undefined, maxSize: undefined }); // no limit at all
  assert.equal(await limitSizes(stack.radarr), "changed");
  const numbers = ({ minSize, preferredSize, maxSize }) => [minSize, preferredSize, maxSize];
  assert.deepEqual(numbers(radarr.sizes[1]), [3, 10, 42]);
  assert.deepEqual(numbers(radarr.sizes[2]), [8, 35, 42]);
});

test("Sonarr 5 shows its limits somewhere else, and we still find them", async (t) => {
  const { stack, world } = await startStack(t);
  world.setup.sonarr.isFive = true;
  assert.equal(await limitSizes(stack.sonarr), "already there");
  world.setup.sonarr.sizes[0].maxSize = 400;
  assert.equal(await limitSizes(stack.sonarr), "changed");
  assert.equal(world.setup.sonarr.sizes[0].maxSize, 42);
});

test("Sonarr 5: a size that you picked yourself stays there too", async (t) => {
  const { stack, world } = await startStack(t);
  const { sonarr } = world.setup;
  sonarr.isFive = true;
  Object.assign(sonarr.sizes[1], { minSize: 3, preferredSize: 10, maxSize: 60 });
  assert.equal(await limitSizes(stack.sonarr), "changed");
  const { minSize, preferredSize, maxSize } = sonarr.sizes[1];
  assert.deepEqual([minSize, preferredSize, maxSize], [3, 10, 42]);
});

test("Sonarr can leave the year out on purpose. That isn't a name with a year", async (t) => {
  const { stack, world } = await startStack(t);
  const { sonarr } = world.setup;
  for (const [before, after] of Object.entries({
    "{Series TitleWithoutYear}": "{Series TitleYear}",
    "{Series CleanTitleTheWithoutYear} [x]": "{Series CleanTitleTheYear} [x]",
    "{series titlewithoutyear}": "{series titleyear}",
  })) {
    sonarr.names.seriesFolderFormat = before;
    assert.equal(await putYearInNames(stack.sonarr), "changed");
    assert.equal(sonarr.names.seriesFolderFormat, after);
  }
  sonarr.names.seriesFolderFormat = "{Series TitleWithoutYear} ({Series Year})"; // here it does have one
  assert.equal(await putYearInNames(stack.sonarr), "already there");
});

test("all of it on another PC: the door number still says which qBittorrent is yours", async (t) => {
  const { findLink, otherOne } = await import("../server/links.js");
  const { stack, world } = await startStack(t);
  const [link] = links;
  await connect(stack, link);
  const [made] = world.setup.radarr.links;
  const at = (host, port, id) => ({ ...made, id, name: `at ${port}`, fields: made.fields.map((box) => ({ ...box, value: { host, port }[box.name] ?? box.value })) });
  const look = async (address, ...saved) => {
    stack.qbittorrent.inside = address;
    world.setup.radarr.links = saved;
    return [(await findLink(stack, link))?.id, (await otherOne(stack, link))?.address];
  };
  const nas = "http://192.168.1.50:8080";
  assert.deepEqual(await look(nas, at("192.168.1.50", 8080, 1)), [1, undefined]);
  assert.deepEqual(await look(nas, at("192.168.1.50", 8081, 2)), [undefined, "192.168.1.50:8081"]);
  assert.deepEqual(await look("http://nas:8080", at("NAS", 8080, 1)), [1, undefined]); // Windows doesn't care about capitals

  // You know it as localhost, and Radarr knows it by your PC's address. One with your number is yours, and then the one next to it isn't.
  const here = "http://localhost:8080";
  assert.deepEqual(await look(here, at("192.168.1.5", 8080, 1)), [1, undefined]);
  assert.deepEqual(await look(here, at("192.168.1.5", 8081, 2), at("192.168.1.5", 8080, 1)), [2, "192.168.1.5:8081"]);
  assert.deepEqual(await look(here, at("192.168.1.5", 8081, 2)), [2, undefined]); // only maybe another one, so no false alarm
});

test("Jellyfin skipped an empty folder. There's something in it by now, so the script makes it look again", async (t) => {
  const { stack, world } = await startStack(t);
  const { jellyfin } = world.setup;
  Object.assign(jellyfin, { folders: ["/data/media/movies", "/data/media/tv"], skipped: ["/data/media/tv"] });
  const setUp = () => setUpJellyfin(stack.jellyfin, jellyfin.who, { movies: "/data/media/movies", tv: "/data/media/tv" });
  assert.equal(await setUp(), "changed");
  assert.deepEqual(jellyfin.skipped, []);
  assert.equal(await setUp(), "already there");
});

test("the script can't reach your real Radarr, not even by mistake", async () => {
  const code = 'await import("./setup/practice.js"); await fetch("http://127.0.0.1:7878/ping").catch(() => {}); console.log("got through")';
  const run = promisify(execFile)(process.execPath, ["--input-type=module", "-e", code], { cwd: new URL("..", import.meta.url) });
  await assert.rejects(run, (error) => {
    assert.equal(error.code, 1);
    assert.match(error.stderr, /Stopped\. 127\.0\.0\.1:7878 isn't part of the practice copy\./);
    assert.equal(error.stdout, "");
    return true;
  });
});
