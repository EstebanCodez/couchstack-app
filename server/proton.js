// What Proton VPN writes down on this PC, in your own folder: the port it has right now, if its kill switch is on, if your server
// is one for P2P, and if it comes back after a restart.
// There's no official way to ask it on Windows. So a new version can change this, and then we find nothing and say so.
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { isP2p } from "./p2p.js";

const { LOCALAPPDATA } = process.env;
const home = `${LOCALAPPDATA}\\Proton\\Proton VPN`;

export async function readProton(folder = home) {
  const read = (...file) => readFile(path.join(folder, ...file), "utf8").catch(() => "");
  // A full log gets another name, and a new one starts. So right after that, the last line can be in the old one.
  const [old, log, settings] = await Promise.all([read("Logs", "client-logs.1.txt"), read("Logs", "client-logs.txt"), read("Storage", "GlobalSettings.json")]);
  const both = `${old}\n${log}`;
  // Another server gives you another port. So only what's below the last time you switched counts.
  const port = findPort(both.slice(both.lastIndexOf("[CONNECTION_PROCESS] Status updated to") + 1));
  const storage = path.join(folder, "Storage");
  const comesBack = ![findSwitch(settings, "IsAutoLaunchEnabled"), findSwitch(await readYours(storage), "IsAutoConnectEnabled")].includes(false);
  return { port, killSwitch: findKillSwitch(settings), p2p: await isP2p(both, storage, port), comesBack };
}

// Starting with your PC is in the settings for everybody, and connecting by itself is in your own. Both are on until somebody changes
// them. Two people with Proton VPN on this PC? Then the newest file is from who's using it now.
async function readYours(folder) {
  try {
    const files = (await readdir(folder)).filter((file) => /^UserSettings.*\.json$/i.test(file)).map((file) => path.join(folder, file));
    const times = await Promise.all(files.map(async (file) => (await stat(file)).mtimeMs));
    return await readFile(files[times.indexOf(Math.max(...times))], "utf8");
  } catch {
    return "";
  }
}

// With port forwarding on, it says so every ten seconds. Is the last time longer ago than 90 seconds? Then that port is gone.
// It also has a line for when it gives a port back, and that one doesn't count.
export function findPort(log, now = Date.now()) {
  const line = /^\uFEFF?(\S+Z) .*Received PortForwarding Status '(\w+)'.*Port pair (\d+)->(\d+)/;
  for (const words of log.split(/\r?\n/).reverse()) {
    const [, time, status, inside, outside] = words.match(line) ?? [];
    if (!time) continue;
    if (now - new Date(time) > 90_000) return null;
    const isGood = ["SleepingUntilRefresh", "PortMappingCommunication"].includes(status) && inside === outside;
    if (isGood && outside > 1023 && outside < 65536) return Number(outside);
  }
  return null;
}

// true, false, or null when we can't tell.
export const findKillSwitch = (settings) => findSwitch(settings, "IsKillSwitchEnabled");

export function findSwitch(settings, name) {
  const [, answer] = settings.match(new RegExp(`"${name}"\\s*:\\s*"?(true|false)`, "i")) ?? [];
  return answer ? answer.toLowerCase() === "true" : null;
}
