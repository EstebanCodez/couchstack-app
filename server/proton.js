// What Proton VPN writes down on this PC, in your own folder: the port it has right now, and if its kill switch is on.
// There's no official way to ask it on Windows. So a new version can change this, and then we find nothing and say so.
import { readFile } from "node:fs/promises";
import path from "node:path";

const { LOCALAPPDATA } = process.env;
const home = `${LOCALAPPDATA}\\Proton\\Proton VPN`;

export async function readProton(folder = home) {
  const read = (...file) => readFile(path.join(folder, ...file), "utf8").catch(() => "");
  // A full log gets another name, and a new one starts. So right after that, the last line can be in the old one.
  const [old, log, settings] = await Promise.all([read("Logs", "client-logs.1.txt"), read("Logs", "client-logs.txt"), read("Storage", "GlobalSettings.json")]);
  return { port: findPort(`${old}\n${log}`), killSwitch: findKillSwitch(settings) };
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
export function findKillSwitch(settings) {
  const [, answer] = settings.match(/"IsKillSwitchEnabled"\s*:\s*"?(true|false)/i) ?? [];
  return answer ? answer.toLowerCase() === "true" : null;
}
