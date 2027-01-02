// Watches the VPN box. Every minute it looks, repairs two things that break quietly, and remembers what it saw.
import { isIP } from "node:net";
import { ask } from "./apps.js";
import * as realEngine from "./engine.js";

const card = "tun0"; // the VPN's network card inside the box
const cantTell = { name: "VPN, can't tell", state: "unknown" };

export function watchBox(stack, engine = realEngine) {
  let light = cantTell;
  let lookedAt = 0;

  async function look() {
    // It can go wrong halfway, when something is restarting. Then look again soon. Never stop looking.
    const seen = await lookOnce(stack, engine).catch(() => ({ light: cantTell, repaired: true }));
    light = seen.light;
    lookedAt = Date.now();
    const again = setTimeout(look, seen.repaired ? 15_000 : 60_000); // after a repair, look again soon
    again.unref(); // when the rest of the program is done, this doesn't keep it running
  }
  look();

  // An old answer isn't an answer. The PC may have been asleep.
  return { light: () => (Date.now() - lookedAt < 180_000 ? light : cantTell) };
}

export async function lookOnce({ gluetun, qbittorrent }, engine) {
  try {
    const [box, tenant] = await Promise.all([engine.startedAt("gluetun"), engine.startedAt("qbittorrent")]);
    // Did you stop one yourself? Then it stays off.
    for (const name of ["gluetun", "qbittorrent"]) {
      if (await engine.isStopped(name)) {
        return { light: off(`${name} is stopped`, "To use it again, click start next to it in Docker Desktop.") };
      }
    }

    // 1. The dead room. Gluetun came back with a new network, and qBittorrent is still sitting in the old one.
    if (box > tenant) {
      await engine.restart("qbittorrent");
      say("The VPN box restarted, so qBittorrent was restarted too.");
      return { light: cantTell, repaired: true };
    }
  } catch {
    return { light: off("The download box isn't running", "Open Docker Desktop and give it a minute.") };
  }

  let wrongKey; // that one never repairs itself, so you have to know
  const noAnswer = (words) => (problem) => {
    if (problem.what === "key") wrongKey ??= words ?? problem.message;
    return null;
  };
  const [here, inside, settings, port] = await Promise.all([
    engine.addressHere(),
    engine.addressInside(),
    ask(qbittorrent, "/api/v2/app/preferences", { seconds: 4 }).catch(noAnswer()),
    ask(gluetun, "/v1/portforward", { seconds: 4 }).then((answer) => answer.port, noAnswer(gluetunKey)), // 0: no port to hand over. null: no answer
  ]);

  // 2. Parked. Gluetun puts qBittorrent on a dead end when it stops, and sometimes forgets to bring it back.
  if (settings && inside && inside !== here && isParked(settings, port)) {
    const right = { current_network_interface: card, ...(port && { listen_port: port }) };
    await ask(qbittorrent, "/api/v2/app/setPreferences", { method: "POST", form: { json: JSON.stringify(right) } });
    say("qBittorrent was still parked, so it got its port back.");
    return { light: cantTell, repaired: true };
  }
  return { light: vpnLight({ here, inside, settings, port, wrongKey }) };
}

const isParked = (settings, port) =>
  settings.current_network_interface !== card || (port > 0 && settings.listen_port !== port);

// Green only when every single thing is right. "Can't tell" is never green.
export function vpnLight({ here, inside, settings, port, wrongKey }) {
  if (isIP(inside) && inside === here) { // the worst one, so it goes first
    return off("Your downloads don't go through the VPN", "Stop the box now, and do the checks in the VPN guide again.");
  }
  if (!settings && !wrongKey) return off("The download box isn't answering", "It usually repairs itself within a minute or two.");
  if (inside === null && isIP(here)) { // this PC gets out, and the box doesn't
    return { ...off("Downloads are paused", "The VPN in the box is off. They'll resume when it's back."), paused: true };
  }
  if (wrongKey) return { ...cantTell, note: { title: "Can't check your VPN box", words: wrongKey } };
  if (!isIP(inside) || !isIP(here)) return cantTell; // like "try again later". That isn't an address
  if (isParked(settings, port)) return off("Downloads are stuck", "qBittorrent is waiting for its port. Give it a minute.");
  if (port === null) return cantTell; // qBittorrent may have the wrong port
  return { name: "VPN on", state: "on" };
}

// The Windows app has its own copy of your keys.
const gluetunKey = `Gluetun doesn't accept the saved key. ${process.versions.electron ? "Put the old GLUETUN_KEY back in secrets.env, and start the box again." : "Check GLUETUN_KEY in secrets.env, and restart Couchstack."}`;
const off = (title, words) => ({ name: "VPN off", state: "off", note: { title, words } });
const say = (words) => console.log(`${new Date().toLocaleTimeString()} ${words}`);
