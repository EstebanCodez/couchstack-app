// Starts all five pretend apps at once. Your own two eyes use this (npm run pretend), and so do the tests.
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { start as startApp } from "../server/server.js";
import { openSettings } from "../server/settings.js";
import { pretendEngine, startGluetun } from "./box.js";
import { startJellyfin, startProwlarr, startQbittorrent } from "./others.js";
import { pretendPC } from "./pc.js";
import { start as startRadarr } from "./radarr.js";
import { start as startSonarr } from "./sonarr.js";
import { makeWorld } from "./world.js";

const fakes = {
  Radarr: { start: startRadarr, port: 27878 },
  Sonarr: { start: startSonarr, port: 28989 },
  Prowlarr: { start: startProwlarr, port: 29696 },
  qBittorrent: { start: startQbittorrent, port: 28080 },
  Jellyfin: { start: startJellyfin, port: 28096 },
  Gluetun: { start: startGluetun, port: 28000 },
};

// Gives back the servers, and the list you'd have in apps.json. Port 0 means "any free port".
export async function startFakes(world, { anyPort = false } = {}) {
  const servers = [];
  const apps = [];
  for (const [name, fake] of Object.entries(fakes)) {
    if (name === "Gluetun" && !world.box) continue; // most people don't have a VPN box
    const server = fake.start({ port: anyPort ? 0 : fake.port, world });
    await once(server, "listening");
    servers.push(server);
    const type = name.toLowerCase();
    const address = `http://127.0.0.1:${server.address().port}`;
    world.addresses[type] = address;
    apps.push({ name, type, address, key: "KEY" });
  }
  return { servers, apps };
}

// For one test: the five pretend apps, the middleman, and a way to ask it things. Closes itself when the test ends.
// fresh means: a PC where our app has never run. It gets a real, empty folder for its settings.
// without leaves one app out, like on the PC of somebody who doesn't use it.
// phones are the ones you said yes to before, and phoneDoor changes how that door works.
export async function startAll(t, { key = "pretend-key", box = null, fresh = false, without, phones, phoneDoor, login } = {}) {
  const world = Object.assign(makeWorld(), { box });
  const { servers, apps } = await startFakes(world, { anyPort: true });
  t.after(() => servers.forEach((server) => server.close())); // here already, for when your middleman can't start
  const mine = apps.filter((app) => app.type !== without);
  const folder = fresh && (await mkdtemp(path.join(tmpdir(), "couchstack-")));
  const pc = pretendPC(world);

  async function open() {
    const settings = fresh ? await openSettings(folder) : { apps: mine, getSecret: () => key, save: async () => {}, phones };
    const door = startApp({
      port: 0,
      ...settings,
      engine: pretendEngine(world),
      pc,
      tell(title, words, how) { // what Windows would show you
        (world.told ??= []).push(title);
        world.lastTold = { words, ...how };
      },
      login, // what Windows knows about starting with your PC
      phoneDoor: { port: 0, homes: () => world.homes ?? [{ name: "Wi-Fi", address: "127.0.0.1" }], ...phoneDoor },
    });
    await once(door, "listening");
    return door;
  }
  let app = await open();
  t.after(async () => {
    app.close();
    if (fresh) await rm(folder, { recursive: true });
  });
  // Like when your PC restarts. The new middleman only knows what's in its folder.
  const restart = async () => {
    app.close();
    app = await open();
  };

  const homeOf = (door) => `http://127.0.0.1:${door.address().port}`;
  const ask = async (path, send) => {
    const reply = await fetch(homeOf(app) + path, send && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(send),
    });
    return { number: reply.status, answer: await reply.json() };
  };
  // Waits until nobody asks the pretend apps anything anymore. So then everything that happens once a minute is done.
  const quiet = async (times = 5) => {
    for (let still = 0, last; still < times; last = world.questions) {
      await new Promise((done) => setTimeout(done, 10));
      still = !world.busy && world.questions === last ? still + 1 : 0;
    }
  };
  return { world, pc, apps, folder, quiet, home: homeOf(app), homeNow: () => homeOf(app), ask, restart };
}
