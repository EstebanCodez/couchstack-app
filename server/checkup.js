// The check-up. It goes past a list of small checks and says in plain words what's wrong, and how to fix it.
import { ourFault, Problem } from "./apps.js";
import { complaints } from "./checks/complaints.js";
import { connections } from "./checks/connections.js";
import { drives, folders } from "./checks/folders.js";
import { awake } from "./checks/awake.js";
import { library } from "./checks/library.js";
import { logins } from "./checks/logins.js";
import { names } from "./checks/names.js";
import { risky } from "./checks/risky.js";
import { sites } from "./checks/sites.js";
import { sizes } from "./checks/sizes.js";
import { versions } from "./checks/versions.js";
import { vpn } from "./checks/vpn.js";

// Each check has:
//   id     its name in our code
//   needs  the apps it's about
//   name   what the page calls it
//   look   looks, and changes nothing. Gives back null when all is well, or what's wrong. With later: true in it when that can wait
//   fix    only when we can fix it: does that, and nothing else
const checks = [
  ...logins, ...connections, vpn, ...folders, drives, ...sizes, names, awake, risky, ...versions, sites, library, ...complaints,
];

export async function runCheckup(stack) {
  const mine = checks.filter((check) => check.needs.every((type) => stack[type]));
  const done = await Promise.all(mine.map((check) => run(check, stack)));
  return done.length ? [...done, ...notConnected(stack)] : [];
}

// These two want a key from you first, so they're easy to forget. Then nobody looked at your VPN, and the page has to say so.
const easyToForget = {
  qbittorrent: "Your VPN wasn't checked, because qBittorrent isn't connected.",
  jellyfin: "Jellyfin isn't connected.",
};
function notConnected(stack) {
  const skipped = checks.filter(({ needs: [type, second] }) => !second && easyToForget[type] && !stack[type]);
  return skipped.map((check) => ({
    id: check.id,
    name: check.name(stack),
    status: "unknown",
    why: `${easyToForget[check.needs[0]]} If you use it, connect it under Apps.`,
  }));
}

// Is somebody pressing that button already, in another window? Then you get the answer to that press. With two at the same
// moment, Radarr gets two links with the same name. After that it says no to every change, and the button never helps again.
export function fix(stack, id) {
  const busy = (stack.busy ??= new Map());
  if (!busy.has(id)) busy.set(id, fixNow(stack, id).finally(() => busy.delete(id)));
  return busy.get(id);
}

// Fix one thing, then look again. "It said yes" isn't proof.
async function fixNow(stack, id) {
  const check = checks.find((one) => one.id === id);
  if (!check?.fix) throw new Problem("There's no button for that.", 404);
  await check.fix(stack);
  return run(check, stack);
}

// Three things can come out: ok, problem, or unknown. Couldn't look? Then it's unknown, and never ok.
async function run(check, stack) {
  const result = { id: check.id, name: check.name(stack) };
  try {
    const found = await check.look(stack);
    if (!found) return { ...result, status: "ok" };
    const { open, ...rest } = found; // open is the whole app, with its key. The page only gets its name and address
    return { ...result, status: "problem", ...rest, ...(open && { app: open.name, address: open.address }) };
  } catch (error) {
    if (error instanceof Problem) return { ...result, status: "unknown", why: error.message };
    console.error(error); // a mistake in our own code, so say where it is. The other checks go on
    return { ...result, status: "unknown", why: ourFault };
  }
}
