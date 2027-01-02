// The first time somebody opens Couchstack. Until setup is over they only see the pages that belong to it, and no menu.
import { Problem } from "./apps.js";

// "apps": the five aren't ready yet. "rest": they are, and the VPN and the search sites are left. "over": from now on it's the whole app.
const steps = ["apps", "rest", "over"];
const pages = ["fresh.html", "setup.html", "vpn.html", "checkup.html"];

// first is what we remember, also when you close Couchstack halfway: the step, if the big button got to the end, the drive
// you picked, and when Proton VPN started to install.
export function makeFirst({ stack, first, save }) {
  const isOver = () => first.step === "over";
  async function change(news) {
    if (isOver()) return;
    const before = { ...first };
    Object.assign(first, news);
    try {
      await save();
    } catch (error) {
      Object.assign(first, before); // it isn't on your drive, so it didn't happen
      throw error;
    }
  }
  if (!steps.includes(first.step)) {
    first.step = "apps";
    if (stack.list.length) change({ step: "over" }).catch(console.error); // you had apps before we kept this, so you're past it
  }

  async function move({ step }) {
    if (!["rest", "over"].includes(step)) throw new Problem("There's no such step.", 400);
    if (!stack.list.length) throw new Problem("Connect at least one app first.", 400);
    await change({ step });
  }

  return {
    now: () => ({ first: first.step, halfway: !isOver() && Boolean(first.halfway) }),
    last: () => (isOver() ? {} : first), // how you left it
    begin: (drive, protonSince) => change({ step: "apps", halfway: true, isWhole: false, drive, protonSince }),
    keepProton: (protonSince) => change({ protonSince }),
    finish: () => change({ step: "rest", halfway: false, isWhole: true }),
    job: ({ body }) => move(body),
    // Which page you get, when you ask for this one.
    pick: (file) => (isOver() || !file.endsWith(".html") || pages.includes(file) ? file : "fresh.html"),
    // Every page brings the menu along. So it gets this class before the page leaves, and you never see the links flash by.
    dress: (page) => (isOver() ? page : String(page).replace("<nav>", '<nav class="first">')),
  };
}
