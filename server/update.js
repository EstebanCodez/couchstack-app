// The newer version, on this PC. With one click, or by itself. This keeps track of how far it is, and tells the page.
import { setTimeout as wait } from "node:timers/promises";

const anHour = 60 * 60 * 1000;
const failed = "Update failed";
const notYet = "Setup isn't done yet";

// newer: is there one? It comes from newer.js.
// installer: gets it and installs it. Only the installed app has one. In your browser there's a link instead.
// isBusy: is "Set it all up" in the middle of something? Then closing the app would leave a PC that's half done.
// isQuiet: is nobody using the app right now?
// updates: your choice on the About page, and what it did by itself. save writes them down.
// patience: how long the app may take to close.
export function makeUpdate({ newer, installer, isBusy, isQuiet = () => false, updates = {}, save = async () => {}, patience = 60_000 }) {
  let step = null; // what it's doing right now
  let percent = 0;
  let problem = null;
  let ready = null; // the newest version we knew when it got the file that's on this PC now
  let inside = null; // the version in that file. GitHub can have a newer one than we knew
  let getting = null;
  let notBefore = 0;

  async function state() {
    const found = await newer();
    if (problem === notYet && !isBusy()) problem = null; // it's done now
    return found.version ? { ...found, canInstall: Boolean(installer), step, percent, problem, hasFailed: problem === failed } : {};
  }

  // Did it start by itself, and do you click halfway? Then you wait for the same download.
  function get(version) {
    if (ready === version) return;
    percent = 0;
    getting ??= installer.download((now) => (percent = Math.floor(now / 10) * 10))
      .then((found) => ([ready, inside] = [version, found ?? version]))
      .finally(() => (getting = null));
    return getting;
  }

  async function open(quietly) {
    step = "opening";
    try {
      await installer.restart(quietly);
    } catch (error) {
      if (quietly) await change({ tried: null }); // it never started, so that wasn't a try
      throw error;
    }
    await wait(patience, null, { ref: false }); // by now this app is closed. Still here? Then it didn't work
    throw new Error("The app didn't close");
  }

  // Get it again next time. The file on this PC could be the reason.
  function stop(error) {
    console.error("The update didn't work:", error);
    ready = step = null;
  }

  async function goAhead(version) {
    try {
      if (!isBusy()) await get(version);
      if (isBusy()) return ([step, problem] = [null, notYet]); // somebody can press that button in the meantime
      if (updates.quietly) await change({ quietly: false }).catch(console.error); // you clicked, so the window opens again
      await open(false);
    } catch (error) {
      stop(error);
      problem = error.code === "ENOSPC" ? "Not enough space on your C: drive" : failed;
    }
  }

  // Couldn't write it down? Then it didn't change either.
  async function change(what) {
    const before = { ...updates };
    Object.assign(updates, what);
    try {
      await save();
    } catch (error) {
      for (const name of Object.keys(what)) updates[name] = before[name];
      throw error;
    }
  }

  // Once a minute. It gets the newer version, and waits until nobody is using the app.
  // It tries each version one time. Or else a setup file that doesn't work would close your app every ten minutes.
  async function byItself() {
    const canGo = () => !updates.isOff && !step;
    if (!installer || !canGo() || getting || Date.now() < notBefore) return;
    try {
      const { version } = await newer();
      if (!version || updates.tried === version) return;
      await get(version);
      const isTheMoment = () => canGo() && !isBusy() && isQuiet();
      if (!isTheMoment() || updates.tried === inside) return;
      await change({ tried: inside, quietly: true });
      if (!isTheMoment()) return await change({ tried: null }); // you opened the window just now
      await open(true);
    } catch (error) {
      notBefore = Date.now() + (step === "opening" ? 24 : 1) * anHour;
      if (!step || step === "opening") stop(error); // did you click in the meantime? Then goAhead tells you
    }
  }

  return {
    byItself,
    "GET /api/newer": state,
    "POST /api/update": async () => {
      const { version } = await newer();
      if (version && installer && !step) { // a second click changes nothing
        [step, problem] = ["getting", null];
        goAhead(version); // no await, because this can take minutes. The page asks how far it is
      }
      return state();
    },
    "GET /api/updates": () => ({ canInstall: Boolean(installer), isOn: !updates.isOff }),
    "POST /api/updates": async ({ body }) => {
      await change({ isOff: !body.isOn, ...(body.isOn && { tried: null }) }); // you want it, so it may try again
      return { canInstall: Boolean(installer), isOn: !updates.isOff };
    },
  };
}
