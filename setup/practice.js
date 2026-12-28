// The practice copy, and a guard that keeps this whole folder away from your real apps.
import path from "node:path";
import { parseEnv } from "node:util";
import { Problem, ask } from "../server/apps.js";
import { readText } from "../server/settings.js";
import { until } from "../server/wait.js";

// port is the door on your PC. inside is what the other containers call it.
const apps = [
  { name: "Radarr", port: 17878, inside: "http://radarr:7878" },
  { name: "Sonarr", port: 18989, inside: "http://sonarr:8989" },
  { name: "Prowlarr", port: 19696, inside: "http://prowlarr:9696" },
  { name: "qBittorrent", port: 18080, inside: "http://qbittorrent:18080" },
  { name: "Jellyfin", port: 18096, inside: "http://jellyfin:8096" },
];

// The guard. From here on every request goes through this first, also the ones in files we borrow from server.
// The port is what counts: 17878 is practice, 7878 is your real Radarr.
const doors = [17878, 18989, 19696, 18080, 18096].map((port) => `127.0.0.1:${port}`);
const realFetch = globalThis.fetch;
globalThis.fetch = (address, options) => {
  const { host } = new URL(address);
  if (doors.includes(host)) return realFetch(address, options);
  console.error(`Stopped. ${host} isn't part of the practice copy.`);
  process.exit(1);
};

// Reads .env and gives back the five apps, the way the rest of the code wants them.
export async function openPractice(folder) {
  const text = await readText(folder, ".env");
  const secrets = parseEnv(text);
  const stack = {};
  for (const { name, port, inside } of apps) {
    const type = name.toLowerCase();
    stack[type] = { name, type, address: `http://127.0.0.1:${port}`, inside, key: secrets[`${name.toUpperCase()}_KEY`] };
  }
  // Only letters and numbers. A # would start a note, and then the rest of your password is gone. qBittorrent wants six or more.
  const password = /^PRACTICE_PASSWORD=([a-z0-9]{6,})\s*$/im.exec(text)?.[1];
  if (!password) throw new Problem(`There's no PRACTICE_PASSWORD of six or more letters and numbers in ${path.join(folder, ".env")} yet.`);
  return { stack, password };
}

// How you can tell that each one is awake. They don't agree on it.
const signs = {
  qbittorrent: ["/api/v2/app/version", async (reply) => reply.status === 403], // "who are you?" means awake
  jellyfin: ["/health", async (reply) => (await reply.text()) === "Healthy"], // it says Degraded while it starts
};
const usualSign = ["/ping", async (reply) => reply.ok];

export async function waitFor(app) {
  const [address, isGood] = signs[app.type] ?? usualSign;
  const awake = await until(async () => {
    try {
      return await isGood(await fetch(app.address + address, { signal: AbortSignal.timeout(4000) }));
    } catch {
      return false; // nobody there yet, and that's normal
    }
  }, 90);
  if (!awake) throw new Problem(`${app.name} didn't answer in 90 seconds. Is Docker Desktop running, and the practice copy?`);
}

// A second look: these three can say who they are. Your real ones say Radarr, not Practice Radarr.
export async function checkName(app, path) {
  const { instanceName } = await ask(app, path);
  if (instanceName !== `Practice ${app.name}`) throw new Problem(`This ${app.name} calls itself ${instanceName}. That's not the practice one.`);
}
