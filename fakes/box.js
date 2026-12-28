// A pretend VPN box: a pretend Gluetun, and a pretend Docker that remembers what was restarted.
import { pretend } from "./pretend.js";

const minute = 60_000;

export function makeBox() {
  return {
    port: 41202, // the one the VPN company gave us
    here: "203.0.113.7", // home
    inside: "198.51.100.42", // what the world sees when qBittorrent goes outside
    started: { gluetun: new Date(Date.now() - 10 * minute), qbittorrent: new Date(Date.now() - 9 * minute) },
    restarted: [],
    stopped: [], // the ones somebody pressed stop on
    noDocker: false, // true: Docker Desktop is closed
  };
}

export function startGluetun({ port, world }) {
  return pretend({
    port,
    name: "gluetun",
    world,
    key: "pretend-key",
    answers: { "GET /v1/portforward": () => [200, { port: world.box.port }] },
  });
}

// The same questions as server/engine.js, without Docker.
export const pretendEngine = (world) => ({
  startedAt: async (name) => {
    if (world.box.noDocker) throw new Error("no docker");
    return world.box.started[name];
  },
  isStopped: async (name) => world.box.stopped.includes(name),
  restart: async (name) => {
    world.box.restarted.push(name);
    world.box.started[name] = new Date();
  },
  addressInside: async () => world.box.inside,
  addressHere: async () => world.box.here,
});
