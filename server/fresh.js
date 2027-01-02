// Sets up an empty PC. You press one button, and this goes down a list.
// Every step looks first if it's done already. So when one goes wrong, you can press the button again.
import { addFolder, setLogin } from "../setup/basics.js";
import { setUpJellyfin } from "../setup/jellyfin.js";
import { setUpQbittorrent } from "../setup/qbittorrent.js";
import { ask, isOnThisPC, ourFault, Problem } from "./apps.js";
import { fix, runCheckup } from "./checkup.js";
import { connectApp, findApps } from "./finder.js";
import { isProtonComing, noCard } from "./qbittorrent.js";
import { until } from "./wait.js";

// It goes wrong in one of them? The ones after it still get their turn.
const steps = [
  { name: "Install the apps", work: getPrograms },
  { name: "Create the folders", work: ({ pc, places }) => pc.makeFolders(places) },
  { name: "Set up qBittorrent", work: setUpDownloads },
  { name: "Set up Radarr", work: (job, say) => setUpThree(job, say, "radarr", job.places.movies) },
  { name: "Set up Sonarr", work: (job, say) => setUpThree(job, say, "sonarr", job.places.tv) },
  { name: "Set up Prowlarr", work: (job, say) => setUpThree(job, say, "prowlarr") },
  { name: "Set up Jellyfin", work: setUpWatching },
  { name: "Connect the apps", work: pressTheButtons },
];

// Everything goes under one folder on one drive. Then a finished movie doesn't have to be copied.
const placesOn = (drive) => ({
  downloads: `${drive}\\data\\downloads`,
  movies: `${drive}\\data\\media\\movies`,
  tv: `${drive}\\data\\media\\tv`,
});

export function makeFresh({ stack, save, pc, first, tell = () => {} }) {
  const { isWhole, protonSince, drive } = first.last();
  let lastDrive = drive; // the apps that are done look there, so the page picks that one again
  let list = isWhole ? steps.map(({ name }) => ({ name, state: "done" })) : []; // the steps, and how far each one is
  stack.protonSince = protonSince; // you closed Couchstack, and it was still on its way. Is it here now?
  let busy = false;
  let isWaiting = false; // for Proton VPN
  let sleeps = false; // does this PC fall asleep by itself? Then that's one more thing for you
  const ours = new Set(); // the apps we got ourselves. In the ones you had already, your own choices stay
  const noLogin = new Set(); // and of those, the ones that don't have your new login yet

  async function look() {
    if (busy) return { can: true, drives: [], missing: [], busy, steps: list, sleeps, ...first.now() };
    const [drives, gone, isGoing, other] = await Promise.all([pc.drives(), findMissing(), isProtonComing(stack), pc.otherVpn()]); // all at once, because Windows takes its time
    const missing = drives ? gone : [];
    const isComing = isGoing || undefined;
    const vpn = !drives ? undefined : isComing || pc.has("proton") ? "Proton VPN" : other;
    const known = missing.filter((app) => stack[app.type]).map((app) => app.name); // these worked before. Did you uninstall them, or are they only closed?
    return { can: Boolean(drives), drives: drives ?? [], known, missing: missing.map((app) => app.name), busy, steps: list, vpn, isComing, lastDrive, prowlarr: stack.prowlarr?.address, ...first.now() };
  }

  // It's not on this PC, and nobody is at its door, or somebody else is. Did you uninstall it once? Then its settings are
  // still here, or we still know it from then, and it counts as closed. This only looks, so it saves nothing.
  async function findMissing() {
    const [apps] = await Promise.all([findApps(stack, async () => {}, pc), pc.findPrograms()]); // it can be in another folder than we think
    return apps.filter((app) => isGone(app) && !pc.has(app.type));
  }
  const isGone = (app) => {
    if (app.type === "qbittorrent" && stack.box) return false; // that one lives in your VPN box
    return isOnThisPC(app) && ["missing", "closed", "strange"].includes(app.state); // on another PC, closed only means closed
  };

  async function begin({ name, password, drive, proton }) {
    if (busy) throw new Problem("It's already running.", 400);
    if (!/^[a-z0-9]{3,20}$/i.test(name ?? "")) throw new Problem("Pick a name of 3 to 20 letters and numbers, without spaces or accents.", 400);
    if (!(password?.length >= 8)) throw new Problem("Make the password 8 letters or longer.", 400);
    busy = true; // before we wait for anything, so a second click finds it busy
    try {
      const drives = (await pc.drives()) ?? [];
      if (!drives.some((one) => one.name === drive)) throw new Problem("That drive isn't there anymore. Pick another one.", 400);
      const missing = await findMissing();
      const doorOf = ({ type }) => pc.doorsOf(type)[0]; // the one it gets. qBittorrent's second door is only for a VPN box
      const taken = missing.find((app) => app.state === "strange" && app.address.endsWith(`:${doorOf(app)}`));
      if (taken) throw new Problem(`Another program is in the way of ${taken.name}. It uses port ${doorOf(taken)}. Close programs you don't need, also the ones next to the clock, and try again. If that doesn't help, restart your PC.`, 400);
      const places = placesOn(drive);
      await pc.makeFolders(places).catch((error) => {
        console.error(error);
        throw new Problem(`Couldn't make folders on drive ${drive}. It may be full or locked. Fix that or pick another drive, then try again.`, 400);
      });
      const isAgain = first.last().halfway || list.some((step) => step.state !== "done"); // it didn't get to the end last time
      await first.begin(drive, stack.protonSince); // so you can go on where you were, also when your PC stops halfway
      lastDrive = drive;
      stack.protonFailed = false; // that was the last time
      const isHere = !stack.qbittorrent || isOnThisPC(stack.qbittorrent); // downloads on another PC? Then this one may sleep
      sleeps = isHere && (await pc.sleepsAfter().catch(() => 0)) > 0;
      list = steps.map((step) => ({ name: step.name, state: "waiting" }));
      goDown({ stack, save, pc, first, missing, ours, noLogin, who: { name, password }, places, isAgain, proton: Boolean(proton) && !pc.has("proton") });
    } catch (error) {
      busy = false;
      throw error;
    }
    return look();
  }

  async function goDown(job) {
    for (const [i, step] of steps.entries()) {
      const line = list[i];
      line.state = "busy";
      try {
        await step.work(job, (words) => line.state === "busy" && (line.words = words)); // it can still be counting when it went wrong
        list[i] = { name: step.name, state: "done" };
      } catch (error) {
        // Did it need something that went wrong above it? Then this one isn't wrong itself. It waits for the next time.
        const waits = error.what === "later" || (step === steps.at(-1) && list.some((one) => one.state === "problem")); // the last one needs all the others
        Object.assign(line, waits ? { state: "waiting", words: "" } : { state: "problem", words: wordsFor(error, job.isAgain) });
      }
    }
    const isDone = list.every((step) => step.state === "done");
    if (isDone) {
      ours.clear(); // from now on they count as yours, so what you change stays
      await first.finish().catch(console.error);
    }
    busy = false;
    if (isDone) tell("All five apps are installed and connected", "Now it's your turn. Open Couchstack for the last steps.");
    else tell("Setup isn't finished yet", "Open Couchstack to see what's wrong.");
    if (job.isProtonStarted) await waitForProton();
  }

  // It can take minutes longer than the five. Nobody wants to keep looking at a page for that, so say when it's there. The page
  // stops believing it after a quarter of an hour. This doesn't, because on slow internet it still gets there.
  async function waitForProton() {
    if (isWaiting) return; // you pressed the button twice
    isWaiting = true;
    let isLate = false;
    while (await pc.isInstalling()) {
      isLate = true;
      const pause = (await isProtonComing(stack)) ? 3000 : 60_000;
      await new Promise((done) => setTimeout(done, pause).unref());
    }
    isWaiting = false;
    stack.protonFailed = !pc.has("proton"); // for the pages, because somebody can open them later
    if (stack.protonFailed) tell("Proton VPN didn't install", "Open Couchstack to get it another way.");
    else if (isLate) tell("Proton VPN is installed", "Open Couchstack to turn it on.");
  }

  if (protonSince) pc.isInstalling().then((isGoing) => isGoing && waitForProton()); // you closed Couchstack, and it goes on by itself
  return { "GET /api/fresh": look, "POST /api/fresh": ({ body }) => begin(body), isBusy: () => busy };
}

function wordsFor(error, isAgain) {
  if (!(error instanceof Problem)) console.error(error); // a mistake in our own code, or Windows said no
  // It can be one that we got you the last time, and that took the password from then.
  if (error.what === "key" && isAgain) return "It has another password. If you used a different one the first time, try again with that one. Otherwise, connect it under Apps, then come back and try again.";
  if (error.what === "key") return "You already had this app, with its own password. Connect it under Apps, then come back and try again.";
  if (error.what === "closed") return "It isn't running. Open it, or restart the PC it's on. Then try again.";
  return error instanceof Problem ? error.message : ourFault;
}

// Proton VPN comes along if you left it checked, so Windows still asks once. It's last on the list, and nobody waits for it.
// Didn't it work? Then the five go on without it, and the VPN page has a link to get it.
async function getPrograms(job, say) {
  const { stack, pc, first, missing, ours, noLogin, who, places, proton } = job;
  const wanted = [...missing.map((app) => app.type), ...(proton ? ["proton"] : [])];
  if (!wanted.length) return;
  for (const { type, name } of missing) {
    if (["radarr", "sonarr", "prowlarr"].includes(type)) await pc.keepInside(name, pc.doorsOf(type)[0]);
    // Somebody can open it while the others are still on their way. Without these settings it would download without a VPN.
    if (type === "qbittorrent") {
      await pc.writeFirstSettings(who, noCard, places.downloads, true);
      job.isSafe = true;
    }
  }
  const isHere = (app) => pc.has(app.type);
  let isGoing = false; // it only starts after you click Yes. Until then there's nothing to count, and the page tells you to click it
  let before = await pc.isInstalling(); // Proton VPN can still be busy from the last time
  const count = setInterval(async () => {
    const now = await pc.isInstalling();
    isGoing ||= now > before || missing.some(isHere);
    before = Math.min(before, now);
    if (isGoing && missing.length) say(`${missing.filter(isHere).length} of ${missing.length} installed`);
  }, 1000);
  await pc.install(wanted).finally(() => clearInterval(count));
  if (proton) await first.keepProton((stack.protonSince = Date.now())).catch(console.error);
  job.isProtonStarted = proton; // did you click No? Then it never gets here
  for (const { type } of missing.filter(isHere)) {
    ours.add(type);
    noLogin.add(type);
  }
  const left = missing.filter((app) => !isHere(app)).map((app) => app.name);
  if (left.length) throw new Problem(`Couldn't install ${inWords(left)}. Try again first. If that doesn't help, check your internet and the free space on your C: drive, and update App Installer in the Microsoft Store. Your virus scanner can block an app too. You can see that in Windows Security, under Protection history. You can also install them yourself, from their own websites.`);
}

const inWords = (names) => new Intl.ListFormat("en").format(names); // Radarr, Sonarr, and Jellyfin

// Looks for one app, and saves what it finds. Did you have an older one, at another address? And did we get you a new one now?
// Then that address doesn't count anymore, so this looks again without it.
async function findOne({ stack, save, pc, noLogin }, type) {
  const look = async (known) => (await findApps(known, save, pc)).find((one) => one.type === type);
  const app = await look(stack);
  return noLogin.has(type) && app.state !== "found" ? look({ ...stack, [type]: undefined }) : app;
}

// Starts a program if it isn't running, and waits until it answers. Is another program at its door? Then we don't go in,
// because that one would get your password.
async function wake(job, type, prepare = async () => {}) {
  const { pc, missing } = job;
  let app;
  const isUp = async () => {
    app = await findOne(job, type);
    return ["found", "key", "new"].includes(app.state);
  };
  if (await isUp()) return app;
  if (!pc.has(type)) throw new Problem("It isn't on this PC yet.", 502, missing.some((one) => one.type === type) ? "later" : "no"); // we tried to get it, and the first step says why that didn't work
  await prepare();
  await pc.open(type);
  if (await until(isUp, 90)) return app;
  if (app.state === "slow") throw new Problem("It's still starting. Give it a minute, then try again.");
  if (app.state === "strange") throw new Problem(`Another program uses its port, ${new URL(app.address).port}. Close programs you don't need, also the ones next to the clock, and try again. If you changed ${app.name}'s port yourself, connect it under Apps.`);
  throw new Problem(noAnswer[type] ?? "It doesn't answer. Open it yourself, or restart your PC. Then try again.");
}

// Somebody who had qBittorrent already can have its web page switched off.
const noAnswer = {
  qbittorrent: "Its web page doesn't open. In qBittorrent, look at Tools > Options > WebUI. The box at the top has to be checked, and the port has to be 8080. Then try again.",
};

async function setUpDownloads(job) {
  const { stack, save, pc, who, places, noLogin } = job;
  if (stack.qbittorrent && !noLogin.has("qbittorrent")) return; // it's connected already
  const isOurs = noLogin.has("qbittorrent");
  let app = await wake(job, "qbittorrent", () => job.isSafe || pc.writeFirstSettings(who, noCard, places.downloads, isOurs));
  // Is there a key already, from you or in its own file? Then its login is fine.
  if (app.state === "found" && stack.qbittorrent?.key) app = stack.qbittorrent;
  else await setUpQbittorrent(app, who);
  // Is it still tied to no card? Then we wrote its settings, with your folder. Did you pick another drive this time? Then it
  // gets that one. In your own qBittorrent, that's up to you.
  const { current_network_interface: card } = await ask(app, "/api/v2/app/preferences");
  const wanted = JSON.stringify({ save_path: places.downloads, ...(!card && { current_network_interface: noCard }) });
  if (card === noCard || (isOurs && !card)) await ask(app, "/api/v2/app/setPreferences", { method: "POST", form: { json: wanted } });
  await connectApp(app, (one) => save(one, isOurs));
  noLogin.delete("qbittorrent");
}

// Radarr, Sonarr and Prowlarr. A real Radarr stopped halfway once, in its first minutes on Windows 11. Then this starts it
// again, and goes past all of it once more. Doing it twice does no harm.
async function setUpThree(job, say, type, folder) {
  const { stack, pc } = job;
  // Is yours on another PC, or in a container? Then we can't start it from here, so it gets one chance.
  if (stack[type] && !(isOnThisPC(stack[type]) && pc.has(type))) return setUpOne(job, say, type, folder);
  const isDone = async () => {
    await wake(job, type);
    try {
      await setUpOne(job, say, type, folder);
      return true;
    } catch (error) {
      if (!["closed", "broken"].includes(error.what)) throw error;
      console.error(error.message);
    }
  };
  if (!(await until(isDone, 60))) throw new Problem("It keeps running into a problem. Restart your PC, then try again.");
}

// Did you have the app already? Then its login and its folder stay, and you decide when it gets a newer version. Did we get
// it? Then it can still have a login and folders from years ago. Those make room for yours.
async function setUpOne(job, say, type, folder) {
  const { stack, who, ours, noLogin } = job;
  const isNew = noLogin.has(type);
  // Its key can come a second later. Did you have it already? Then one look is enough.
  const hasKey = async () => (await findOne(job, type)).state === "found" || (stack[type] && !isNew);
  if (!(await until(hasKey, 30))) throw new Problem("It's running, but its key can't be read. Connect it under Apps.");
  const app = stack[type];
  const api = type === "prowlarr" ? "/api/v1" : "/api/v3";
  const screen = `${api}/config/host`; // Settings > General
  const { authenticationMethod, bindAddress } = await ask(app, screen);
  if (isNew || authenticationMethod === "none") await setLogin(app, screen, who, isNew);
  if (folder) await setFolder(app, folder, isNew);
  noLogin.delete(type);
  // Did your PC restart in between? Then ours is empty. But one that only lets this PC in is one of ours: see windows.js. Can't
  // it tell Jellyfin about new files yet? Then it isn't done, so it still gets your limits.
  if (folder && bindAddress === "127.0.0.1" && !(await ask(app, "/api/v3/notification")).length) ours.add(type);
  if (ours.has(type) || (type === "sonarr" && bindAddress === "127.0.0.1")) await getNewest(app, api, say);
}

// Off its list means that new movies don't go there anymore. The folder itself stays, with everything in it.
async function setFolder(app, folder, isNew) {
  const old = await ask(app, "/api/v3/rootfolder");
  if (old.length && !isNew) return;
  await addFolder(app, folder);
  for (const { id, path } of old) if (path !== folder) await ask(app, `/api/v3/rootfolder/${id}`, { method: "DELETE" });
}

// winget can be behind. In December 2026 its Sonarr was too old for its own qBittorrent. All three can get their newest version
// themselves: they download it, stop, and start again. Can't it look right now? Then it stays what it is.
async function getNewest(app, api, say) {
  const newest = (await ask(app, `${api}/update`).catch(() => [])).find((one) => one.installable);
  if (!newest) return;
  say("Getting its newest version.");
  await ask(app, `${api}/command`, { method: "POST", send: { name: "ApplicationUpdate" } });
  const isNew = async () => (await ask(app, `${api}/system/status`).catch(() => ({}))).version === newest.version;
  if (!(await until(isNew, 240))) throw new Problem("It's still getting its newest version. Try again in a few minutes.");
}

async function setUpWatching(job) {
  const { stack, save, who, places, ours, noLogin } = job;
  if (stack.jellyfin && !noLogin.has("jellyfin")) {
    // Did your PC restart a moment ago? Then Jellyfin is still starting: it says "not now", and its door is shut for a moment.
    // Any other answer is fine here.
    const isReady = () => ask(stack.jellyfin, "/Library/VirtualFolders").then(() => true, ({ what }) => !["slow", "closed"].includes(what));
    await until(isReady, 90);
    return looksThere(stack);
  }
  const app = await wake(job, "jellyfin");
  // A new Jellyfin opens its door, closes it again, and only gets ready after that. Until then it says "not now" to everything.
  const isSetUp = () => setUpJellyfin(app, who, places).catch((problem) => {
    if (problem.what === "key") noLogin.delete("jellyfin"); // it has a login already. Once you connect it, the next press leaves that alone
    if (problem.what === "key" && ours.has("jellyfin")) throw new Problem(oldJellyfin);
    if (!["slow", "closed"].includes(problem.what)) throw problem;
  });
  if (!(await until(isSetUp, 90))) throw new Problem("Jellyfin is still starting. Give it a minute, then try again.");
  await connectApp(app, save);
  noLogin.delete("jellyfin");
  await looksThere(stack);
}

const oldJellyfin =
  "It was on this PC before, and still has that name and password. Enter them under Apps, next to Jellyfin. " +
  "If you don't remember them, uninstall Jellyfin and click No when it asks to keep its data folder. Then try again.";

// You had Jellyfin already, or Radarr or Sonarr? Then the folders in there are up to you. But does Jellyfin look where your
// movies and shows land now? No answer from Radarr, or a folder that's gone? Then something else tells you about that.
async function looksThere({ radarr, sonarr, jellyfin }) {
  const known = (await ask(jellyfin, "/Library/VirtualFolders")).flatMap((one) => one.Locations);
  const lists = await Promise.all([radarr, sonarr].filter(Boolean).map((app) => ask(app, "/api/v3/rootfolder").catch(() => [])));
  const homes = lists.flat().filter((one) => one.accessible !== false).map((one) => one.path);
  // An app in a container or on another PC has other names for the same folders. Then we can't tell.
  if ([...known, ...homes].some((folder) => /^[\\/]/.test(folder))) return;
  const tidy = (folder) => `${folder.replace(/[\\/]+$/, "")}\\`.toLowerCase(); // Windows doesn't care about capitals
  const left = homes.filter((home) => !known.some((folder) => tidy(home).startsWith(tidy(folder))));
  if (left.length) throw new Problem(`It doesn't look in ${inWords(left)} yet, so what lands there won't show up. In Jellyfin, open Dashboard > Libraries. Movies and shows each need their own library. Click the three dots on the right one, then Manage library, and add the folder. If you don't have that library yet, click Add Media Library to create it.`);
}

// The check-up knows how to connect them, and how to keep downloads small. So press its buttons. Did you have the app
// already? Then how big a download may be is up to you, and so are your folders and their names.
const upToYou = { "sizes-radarr": "radarr", "sizes-sonarr": "sonarr", names: "sonarr", "folder-radarr": "radarr", "folder-sonarr": "sonarr", risky: "qbittorrent" };

async function pressTheButtons({ stack, ours }) {
  let left;
  // Is qBittorrent still tied to no card? Then it's one of ours, also when your PC restarted in between.
  const settings = stack.qbittorrent && (await ask(stack.qbittorrent, "/api/v2/app/preferences").catch(() => null));
  if (settings?.current_network_interface === noCard) ours.add("qbittorrent");
  // Some of them started a minute ago, and then they can be too busy to answer. So go round until it's all right.
  const goRound = async () => {
    left = [];
    for (const card of await runCheckup(stack)) {
      if (card.status === "ok" || isForYou(card, ours)) continue;
      const now = card.button ? await fix(stack, card.id).catch((error) => (error instanceof Problem ? { why: error.message } : card)) : card;
      if (now.status !== "ok") left.push({ name: card.name, why: now.why });
    }
    return stack.list.length < 5 || !left.length;
  };
  await until(goRound, 60);
  if (stack.list.length < 5) throw new Problem("This needs all five apps first. Fix any problem above, then try again.");
  // Is an app too old, for example? Then that's in why, with what you can do about it. The first one will do.
  if (left.length) throw new Problem(`Not finished yet: ${inWords(left.map((one) => one.name))}. ${left[0].why} Open Setup for more.`);
}

// Some cards have no button, like the one about your VPN. And in an app you had already, your own choices stay. When your PC
// sleeps is your choice too, so that button waits for you.
const isForYou = ({ id, status, button }, ours) => (status === "problem" && !button) || id === "awake" || (id in upToYou && !ours.has(upToYou[id]));
