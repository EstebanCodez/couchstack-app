// The middleman. It has the keys, so the page never sees them.
import { fix, runCheckup } from "./checkup.js";
import { makeCopies } from "./copies.js";
import { makeDoor } from "./door.js";
import { connectApp, findApps, thisPC } from "./finder.js";
import { watchFolders } from "./folderwatch.js";
import { makeFirst } from "./first.js";
import { makeFresh } from "./fresh.js";
import { refuse } from "./guard.js";
import { makeHurry } from "./hurry.js";
import { lookNow } from "./jellyfin.js";
import { makeLeftovers } from "./leftovers.js";
import { bringBack, isHalfGone, lookInside, readLibrary, remove } from "./library.js";
import { watchReleases } from "./newer.js";
import { makePhoneDoor } from "./phone.js";
import { makePicked } from "./picked.js";
import { givePort, lookAgain, openProton, pickVpn, readVpn, syncProton } from "./qbittorrent.js";
import { addMovie, lookForMovie } from "./radarr.js";
import { makeReady } from "./ready.js";
import { search } from "./search.js";
import { stopSeeding } from "./seeding.js";
import { openSettings, usualFolder } from "./settings.js";
import { addShow, listSeasons, lookForShow } from "./sonarr.js";
import { makeStartup } from "./startup.js";
import { readStatus } from "./status.js";
import { makeStuck } from "./stuck.js";
import { makeUpdate } from "./update.js";
import { makeNews } from "./versions.js";
import { watchBox } from "./vpnbox.js";
import { windows } from "./windows.js";

const files = [
  "plex-sans.woff2", "plex-license.txt",
  "index.html", "setup.html", "checkup.html", "phones.html", "style.css", "icon.svg", "icon.png", "couchstack.webmanifest",
  "page.js", "ask.js", "search.js", "seasons.js", "asked.js", "newer.js", "setup.js", "checkup.js", "phones.js",
  "fresh.html", "fresh.js", "vpn.html", "vpn.js", "about.html", "about.js", "theme.js",
  "library.html", "library.js", "menu.js", "copies.html", "copies.js", "keep.js", "rex.js", "move.js", "clock.js", "bar.js", "going.js", "run.js",
];

// port is the number of its door. Everything on the first four lines comes from settings.js.
// The rest is only for the tests, which bring pretend ones.
export function start({
  port, apps, getSecret, save, phones = { list: [] }, savePhones = async () => {},
  seeding = {}, saveSeeding = async () => {},
  updates = {}, saveUpdates = async () => {},
  first = {}, saveFirst = async () => {},
  engine, pc = { ...thisPC, ...windows }, releases, installer, isWindowShut = () => false, tell, login, phoneDoor,
}) {
  const stack = {};
  // Give each app its key, and make them easy to find: stack.radarr, stack.sonarr and so on.
  function fill() {
    stack.list = apps.map((app) => ({ ...app, key: getSecret(app.key) }));
    for (const app of stack.list) stack[app.type] = app;
    for (const app of [stack.radarr, stack.sonarr]) if (app) app.qbittorrent = stack.qbittorrent; // what they get lands there first
    if (stack.gluetun && stack.qbittorrent) stack.qbittorrent.inBox = true; // then it isn't a program that you open
  }
  fill();
  stack.folderNotes = watchFolders();
  stack.pc = pc;
  if (stack.gluetun) stack.box = watchBox(stack, engine);
  setInterval(() => bringBack(stack).catch(() => {}), 60_000).unref();
  setInterval(() => stopSeeding({ stack, seeding, save: saveSeeding }).catch(() => {}), 60_000).unref();
  const copies = makeCopies(stack);
  const finishPicked = makePicked(stack);
  stack.lookAtPick = copies.lookAt; // the Search page wants to know
  copies.recall().catch(() => {});
  setInterval(() => {
    finishPicked().catch(() => {});
    copies.recall().catch(() => {}); // Sonarr can start later than we do
  }, 15_000).unref();
  const { turnOn, ...startup } = makeStartup({ login, stack, first, save: saveFirst, tell });
  turnOn(true).catch(console.error);
  const saveAndFill = async (app, isFresh) => { // isFresh: it has brand-new settings, also when it was here before
    if (!stack.list.length) await saveFirst(); // your first app. So next time we still know that setup isn't over
    const isNew = app.type === "qbittorrent" && (isFresh || app.address !== stack.qbittorrent?.address);
    await save(app);
    fill();
    await turnOn().catch(console.error); // your app is connected, and that's what you came for
    if (!isNew) return;
    seeding.isSet = false; // and on your drive, because you can quit before it's done
    await saveSeeding();
  };

  // Two people can press Add at the same moment now. For the same show, they'd undo each other.
  // So then the second one waits until the first is done. Something else doesn't have to wait.
  const turns = new Map();
  const inTurn = (what, add) => {
    const mine = Promise.resolve(turns.get(what)).catch(() => {}).then(add);
    turns.set(what, mine);
    return mine;
  };

  // Once a minute, also when nobody has the page open. No qBittorrent? Then this does nothing.
  const lookForStuck = makeStuck({ stack, inTurn, tell });
  setInterval(() => syncProton(stack).then(() => lookAgain(stack)).then((isFine) => isFine && lookForStuck()).catch(() => {}), 60_000).unref();

  const clearLeftovers = makeLeftovers({ stack, inTurn });
  setInterval(() => clearLeftovers().catch(() => {}), 60_000).unref();

  if (tell) { // only the installed app can show you a message
    const lookForReady = makeReady({ stack, tell });
    setInterval(() => lookForReady().catch(() => {}), 60_000).unref();
  }

  const hurry = makeHurry(stack);
  // What you can ask from the couch, on a phone too.
  const remote = {
    "GET /api/search": ({ params }) => search(stack, params.get("q")?.trim()),
    "GET /api/seasons": ({ params }) => listSeasons(stack.sonarr, Number(params.get("show"))),
    "GET /api/status": ({ req }) => readStatus(stack, req.headers.host),
    "POST /api/add": ({ body }) => inTurn(`${body.kind} ${body.number}`, () =>
      body.kind === "show" ? addShow(stack.sonarr, body.number, body.seasons) : addMovie(stack.radarr, body.number)),
    "POST /api/hurry": ({ body }) => hurry(body),
    "GET /api/library": ({ req }) => readLibrary(stack, req.headers.host),
    "GET /api/library/item": ({ params }) => lookInside(stack, params.get("kind"), Number(params.get("number"))),
  };
  // Somebody on the couch counts as somebody who's using the app.
  let phoneAsked = 0;
  const couch = Object.fromEntries(Object.entries(remote).map(([name, job]) => [name, (asked) => {
    phoneAsked = Date.now();
    return job(asked);
  }]));
  const forPhones = makePhoneDoor({ jobs: couch, phones, save: savePhones, ...phoneDoor });

  const firstTime = makeFirst({ stack, first, save: saveFirst });
  const { isBusy, ...fresh } = makeFresh({ stack, save: saveAndFill, pc, first: firstTime, tell });

  const isQuiet = () => isWindowShut() && !isHalfGone() && Date.now() - phoneAsked > 10 * 60_000;
  const { byItself, ...update } = makeUpdate({ newer: watchReleases(releases), installer, isBusy, isQuiet, updates, save: saveUpdates });
  setInterval(byItself, 60_000).unref();
  const lookForVersions = tell && makeNews({ stack, updates, save: saveUpdates, tell });
  if (tell) setInterval(() => firstTime.now().first === "over" && lookForVersions().catch(() => {}), 60 * 60_000).unref();

  // What only this PC can ask.
  const jobs = {
    ...remote,
    ...forPhones.jobs,
    "POST /api/look": ({ body }) =>
      body.kind === "show" ? lookForShow(stack.sonarr, body.number) : lookForMovie(stack.radarr, body.number),
    "POST /api/remove": ({ body }) => inTurn(`${body.kind} ${body.number}`, () => inTurn("remove", () => remove(stack, body.kind, body.number))), // two movies can share one download
    "POST /api/copies": ({ body }) => copies.list(body),
    "POST /api/pick": ({ body }) => inTurn(`${body.kind} ${body.number}`, () => copies.pick(body)),
    "POST /api/notice": () => lookNow(stack.jellyfin),
    "POST /api/find": () => findApps(stack, saveAndFill, pc),
    "POST /api/connect": ({ body }) => connectApp(body, saveAndFill),
    "POST /api/checkup": () => runCheckup(stack),
    "POST /api/fix": ({ body }) => fix(stack, body.id),
    ...update,
    ...startup,
    ...fresh,
    "POST /api/first": firstTime.job,
    "GET /api/vpn": async () => givePort(stack, await readVpn(stack)), // you're looking, so don't wait for that minute
    "POST /api/vpn": ({ body }) => pickVpn(stack, body.card),
    "POST /api/proton": () => openProton(stack),
  };

  // Is setup over, and do we know no apps? Then the first page you see is the one that looks for them.
  const home = () => (stack.list.length || firstTime.now().first !== "over" ? "index.html" : "setup.html");
  const door = makeDoor({ files, home, jobs, first: firstTime, refuse: (req) => refuse(req, namesOf(door)) });
  door.listen(port, "127.0.0.1"); // only this PC can knock
  door.on("error", ({ code }) => {
    console.error(`Port ${port} is taken (${code}). Stop Couchstack in your other window with Ctrl+C. If there's no other window, another program is using it. Close that one, or restart your PC.`);
    process.exit(1);
  });
  door.on("close", forPhones.close);
  return door;
}

const namesOf = (door) => [`localhost:${door.address().port}`, `127.0.0.1:${door.address().port}`];

// Started by hand? Then use your own settings, or the ones in the folder you name behind it.
if (import.meta.main) {
  const settings = await openSettings(process.argv[2] ?? usualFolder);
  start({ port: 3000, ...settings }).on("listening", () => console.log("Open http://localhost:3000"));
}
