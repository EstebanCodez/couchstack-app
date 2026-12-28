// One click, and the newer version is on this PC. This keeps track of how far it is, and tells the page.
import { setTimeout as wait } from "node:timers/promises";

// newer: is there one? It comes from newer.js.
// installer: gets it and installs it. Only the installed app has one. In your browser there's a link instead.
// isBusy: is "Set it all up" in the middle of something? Then closing the app would leave a PC that's half done.
// patience: how long the app may take to close.
export function makeUpdate({ newer, installer, isBusy, patience = 60_000 }) {
  let step = null; // what it's doing right now
  let percent = 0;
  let problem = null;

  async function state() {
    const found = await newer();
    return found.version ? { ...found, canInstall: Boolean(installer), step, percent, problem } : {};
  }

  async function goAhead() {
    try {
      if (isBusy()) throw new Error("Set it all up isn't done yet");
      await installer.download((now) => (percent = Math.floor(now / 10) * 10));
      if (isBusy()) throw new Error("Set it all up isn't done yet"); // somebody can press that button in the meantime
      step = "opening";
      await installer.restart();
      await wait(patience, null, { ref: false }); // by now this app is closed. Still here? Then it didn't work
      throw new Error("The app didn't close");
    } catch (error) {
      console.error("The update didn't work:", error);
      problem = "It didn't work";
    }
    step = null;
  }

  return {
    "GET /api/newer": state,
    "POST /api/update": async () => {
      const { version } = await newer();
      if (version && installer && !step) { // a second click changes nothing
        [step, percent, problem] = ["getting", 0, null];
        goAhead(); // no await, because this can take minutes. The page asks how far it is
      }
      return state();
    },
  };
}
