// Is your Proton VPN server one for P2P? That's what these downloads are, and the other servers can block them.
// Its log has the name of your server, and a list next to it has all its servers. It's as unofficial as proton.js.
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

let server; // the one you're on
let lastTime = 0; // when we looked
let known = {}; // and what we found out about it. The list is huge, so we don't read it every five seconds

// true, false, or null when we can't tell.
export async function isP2p(log, folder, port, now = Date.now()) {
  // The log only goes back a few hours. Nothing in there about your server? Then it's the same one as a minute ago. Has it been longer
  // since we looked? Then we could have missed a switch.
  server = findServer(log) ?? (now - lastTime < 5 * 60_000 ? server : undefined);
  lastTime = now;
  if (port) return true; // you only get one on a P2P server
  if (!server) return null;
  const isStale = known.answer === null && now - known.time > 60_000; // Proton can be busy with its list
  if (known.server !== server || isStale) known = { server, time: now, answer: await lookUp(server, folder) };
  return known.answer;
}

// It writes a line each time something changes: connecting, connected to this server, disconnected. Only the last one counts.
export function findServer(log) {
  const line = /\[CONNECTION_PROCESS\] Status updated to (?:.*Connected to server ([^|{]*))?/;
  const last = log.split(/\r?\n/).findLast((words) => line.test(words));
  return last && (last.match(line)[1] ?? "").trim();
}

// Two people with Proton VPN on this PC? Then there are two lists, and the newest is from who's using it now.
async function lookUp(name, folder) {
  try {
    const files = (await readdir(folder)).filter((file) => /^Servers\..+\.bin$/i.test(file)).map((file) => path.join(folder, file));
    const times = await Promise.all(files.map(async (file) => (await stat(file)).mtimeMs));
    return findInList(await readFile(files[times.indexOf(Math.max(...times))]), name);
  } catch {
    return null;
  }
}

// The list has numbers where you'd want names. These are from Proton's own code: github.com/ProtonVPN/win-app
const isServer = 3;
const itsName = 2;
const itsFeatures = 14; // one number for everything it can do: 1 for Secure Core, 2 for Tor, 4 for P2P, 8 for streaming, added up
const p2p = 4;

export function findInList(list, name) {
  let answer = null;
  let hasP2p = false;
  for (const [number, bytes] of readParts(list)) {
    if (number !== isServer) continue;
    const one = Object.fromEntries(readParts(bytes));
    const isGood = (one[itsFeatures] & p2p) > 0;
    hasP2p ||= isGood;
    if (String(one[itsName]) === name) answer = isGood;
  }
  return hasP2p ? answer : null; // not one server for P2P? Then Proton writes its list in another way now
}

// This way of writing is called protobuf. Each part starts with a number that says what it is, and what kind of thing comes next.
function* readParts(bytes) {
  let at = 0;
  // Seven bits of each byte are for the number. The eighth says that there's more of it.
  const readNumber = () => {
    let number = 0;
    for (let step = 1; ; step *= 128) {
      const byte = bytes[at++];
      number += (byte & 127) * step;
      if (!(byte > 127)) return number;
    }
  };
  while (at < bytes.length) {
    const start = readNumber();
    const [number, kind] = [Math.floor(start / 8), start % 8];
    if (kind === 0) yield [number, readNumber()];
    else {
      const size = kind === 2 ? readNumber() : { 1: 8, 5: 4 }[kind];
      if (!(at + size <= bytes.length)) throw new Error("This isn't the list we know, or half of it is missing.");
      yield [number, bytes.subarray(at, (at += size))];
    }
  }
}
