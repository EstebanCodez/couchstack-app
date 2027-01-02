// A drive that's full or gone can't wait until somebody opens the check-up. So the main page looks too.
import { setTimeout as wait } from "node:timers/promises";
import { ask } from "./apps.js";
import { gone, nearlyFull } from "./checks/folders.js";

// Gives you a function. Call it as often as you like, because it only looks once a minute.
export function watchFolders() {
  let notes = [];
  let lookedAt = 0;
  let wasGone = false;
  const last = new Map(); // what each app said

  // A folder on another PC that's off can take Radarr half a minute. Your page doesn't wait that long. It hears about it the next time.
  return async function look(apps) {
    if (Math.abs(Date.now() - lookedAt) < 60_000) return notes; // abs, because Windows can set its clock back
    lookedAt = Date.now();
    await Promise.race([lookNow(apps), wait(3000, null, { ref: false })]);
    return notes;
  };

  async function lookNow(apps) {
    await Promise.all(apps.map(async (app) => last.set(app.type, (await lookAt(app)) ?? last.get(app.type))));
    const found = apps.map((app) => last.get(app.type)).filter(Boolean);
    // One note is enough, and a folder that's gone is worse than one that's nearly full.
    const worst = [...found.flatMap((one) => one.missing), ...found.flatMap((one) => one.full)].find(Boolean);
    // A drive that's asleep needs a moment to wake up. So when it's gone, look once more before you say it.
    const isGone = found.some((one) => one.missing.some(Boolean));
    if (isGone && !wasGone) lookedAt = 0;
    else notes = worst ? [{ title: worst.wrong.replace(/\.$/, ""), words: `${worst.why} On your PC, open Setup for the steps.` }] : [];
    wasGone = isGone;
  }
}

async function lookAt(app) {
  const all = await ask(app, "/api/v3/rootfolder").catch(() => null);
  if (!all) return; // it didn't say, so what it said before still counts
  return { missing: all.map((folder) => gone(app, folder)), full: all.map((folder) => nearlyFull(app, folder, all)) };
}
