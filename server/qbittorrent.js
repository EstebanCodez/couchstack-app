// What only qBittorrent can tell: is the VPN on, and how far is each download right now?
import { isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { ask, isOnThisPC, Problem } from "./apps.js";

// qBittorrent has no idea what a VPN is. It does know which network card it's tied to, and which cards there are right now.
// VPN off means that one is gone. Some VPNs leave it there, and then it has no real address.
export async function checkVpn(qbittorrent, pc) {
  let settings, cards, addresses;
  try {
    [settings, cards] = await Promise.all([
      ask(qbittorrent, "/api/v2/app/preferences", { seconds: 4 }),
      ask(qbittorrent, "/api/v2/app/networkInterfaceList", { seconds: 4 }),
    ]);
    addresses = await addressesOf(qbittorrent, settings.current_network_interface);
  } catch (problem) {
    const light = { name: "VPN, can't tell", state: "unknown", problem };
    // Closed? Then its own light says so already. Anything else needs a few words, and it's nearly always the key.
    if (problem.what === "closed") return light;
    return { ...light, note: { title: "Can't check your VPN in qBittorrent", words: problem.message } };
  }

  const tiedTo = settings.current_network_interface;
  const card = cards.find((one) => one.value === tiedTo);
  if (!tiedTo || (card && !isVpn(card))) {
    const hasVpn = cards.some(isVpn); // no? Then maybe you don't have one, and that's fine too
    return {
      name: "VPN not set",
      state: "off",
      note: {
        title: tiedTo
          ? `qBittorrent uses ${card.name}, which doesn't look like a VPN`
          : `Your downloads ${hasVpn ? "can go around your" : "don't go through a"} VPN`,
        words:
          "Downloads work, but others can see your home's internet address. " +
          (hasVpn
            ? "On your PC, pick your VPN on the VPN page."
            : "A VPN hides it. On your PC, set one up on the VPN page."),
        later: !hasVpn,
      },
    };
  }
  if (tiedTo === noCard) {
    return {
      name: "VPN not picked yet",
      state: "off",
      paused: true,
      note: { title: "Waiting for your VPN", words: "On your PC, the VPN page shows what to do." },
    };
  }
  if (isTaken(card, settings)) {
    return {
      name: "VPN not set",
      state: "off",
      note: { title: `qBittorrent uses ${card.name}, and not Proton VPN`, words: "On your PC, turn on Proton VPN, or pick the VPN that you want on the VPN page." },
    };
  }
  // Next to a card, qBittorrent can have one fixed address. 0.0.0.0 and :: mean all of them, and then it also goes out around your
  // VPN, with the right card picked and all. So does one that isn't your VPN's.
  const fixed = settings.current_interface_address;
  const isOff = addresses.every(isMadeUp) || isUnplugged(card, cards, qbittorrent, pc);
  // Is your VPN off? Then an old address of its own does nothing. One of another card still goes out.
  const goesAround = isOff ? await hasAddress(qbittorrent, cards.filter((one) => one !== card), fixed) : !addresses.includes(fixed);
  if (["0.0.0.0", "::"].includes(fixed) || (fixed && goesAround)) {
    return {
      name: "VPN not set",
      state: "off",
      note: {
        title: "Your downloads can go around your VPN",
        words: `A setting in qBittorrent does that. On your PC, ${isOff ? "turn on your VPN and pick it" : "pick your VPN"} again on the VPN page.`,
      },
    };
  }
  if (isOff) {
    return {
      name: "VPN off",
      state: "off",
      paused: true,
      note: {
        title: "Downloads are paused",
        words:
          "The VPN on your PC is off. Turn it on and they'll resume. " +
          "If it's already on, open the VPN page on your PC and pick it again.",
      },
    };
  }
  // With Proton VPN we can also see if your server is one for these downloads. On another one it's on, and still nothing comes in.
  const { p2p } = isProton(card) && pc.has("proton") && isOnThisPC(qbittorrent) ? await pc.readProton() : {};
  return { name: "VPN on", state: "on", note: p2p === false ? wrongServer : undefined };
}

const wrongServer = {
  title: "Your VPN server can block downloads",
  words: "On your PC, open Proton VPN, go to Countries, then P2P, and connect to one of those. You need a paid plan for that.",
  todo: "Switch to a P2P server",
};

// A qBittorrent that we set up is tied to a card that doesn't exist. So it can't download anything until you pick your VPN.
export const noCard = "not-picked-yet";

const addressesOf = (qbittorrent, card) =>
  ask(qbittorrent, `/api/v2/app/networkInterfaceAddressList?iface=${encodeURIComponent(card)}`, { seconds: 4 });

// Can't we ask that? Then it counts as yes, because "paused" has to be true.
async function hasAddress(qbittorrent, cards, address) {
  if (!address) return false;
  const all = await Promise.all(cards.map((card) => addressesOf(qbittorrent, card.value))).catch(() => null);
  return !all || all.flat().includes(address);
}

// Windows gives a card that's connected to nothing an address like this, so it has something.
const isMadeUp = (address) => /^(169\.254\.|fe80)/i.test(address);

// An old VPN can leave its card behind, with an address and all. qBittorrent can't tell that it isn't connected, but this PC can.
// Does qBittorrent run somewhere else, or does this PC know none of the cards? Then we can't tell either.
function isUnplugged(card, cards, qbittorrent, pc) {
  if (isElsewhere(qbittorrent)) return false; // two PCs can both have an Ethernet, and that says nothing about the VPN over there
  const up = pc.cardsUp() ?? [];
  return cards.some(({ name }) => up.includes(name)) && !up.includes(card.name);
}

// Only a number that isn't one of this PC's own is surely another PC. A name can be anything, also this PC.
export function isElsewhere({ address }) {
  const host = new URL(address).hostname.replace(/^\[|\]$/g, ""); // [::1] is an address too
  const own = Object.values(networkInterfaces()).flat().map((one) => one.address);
  return isIP(host) > 0 && !/^(127\.|0\.0\.0\.0$|::1?$|::ffff:)/.test(host) && !own.includes(host);
}

// Is this card a VPN? value starts with the kind of card, and that's the same word in every language. Windows says iftype53 when a
// program made the card, and the others are from Linux. Some VPNs are the same kind as your own cable. Then the name tells.
// A kind we don't know counts as your own line. Saying that your VPN is on when it isn't is the worst mistake we can make.
const isVpn = ({ name, value }) =>
  !value.startsWith("wireless") && // that's Wi-Fi, also when somebody calls it VPN
  (/^(iftype53|tun\d|utun|wg|proton|nord|mullvad|surfshark)/.test(value) || /vpn|tap|protun|wireguard/i.test(name)) && !forFriends.test(name);
// These only connect your own computers to each other.
const forFriends = /^(tailscale|netbird|zerotier|hamachi|radmin)/i;

// The cards that can be your VPN. One that's switched off isn't on the list.
async function findVpns(qbittorrent, pc) {
  const all = await ask(qbittorrent, "/api/v2/app/networkInterfaceList");
  const cards = all.filter((card) => isVpn(card) && !isUnplugged(card, all, qbittorrent, pc));
  const addresses = await Promise.all(cards.map((card) => addressesOf(qbittorrent, card.value)));
  return cards.filter((card, i) => !addresses[i].every(isMadeUp));
}

export async function readVpn(stack) {
  const { qbittorrent, box, pc } = stack;
  if (!qbittorrent) throw new Problem("qBittorrent isn't connected yet. Do that first, under Apps.", 400);
  if (box) throw new Problem("Your VPN box already does this. The VPN light on Search shows if it's on.", 400);
  const [cards, light, settings] = await Promise.all([findVpns(qbittorrent, pc), checkVpn(qbittorrent, pc), ask(qbittorrent, "/api/v2/app/preferences")]);
  const picked = settings.current_network_interface;
  const isComing = await isProtonComing(stack);
  const card = cards.find((one) => one.value === picked);
  // Is qBittorrent still waiting for its first VPN? Or did Proton go on with another protocol, and does its card have another
  // name now? Then it's clear which one you want.
  const isWaiting = picked === noCard || (!card && isProton({ name: settings.current_interface_name })) || isTaken(card, settings);
  if (stack.hasOldLines && light.state === "on") await hangUp(stack); // is that still going wrong? Then the page doesn't say that all is well
  const answer = { cards, light, picked, isWaiting, isComing, proton: !isComing && pc.has("proton"), hasFailed: Boolean(stack.protonFailed) };
  if (!answer.proton || !isOnThisPC(qbittorrent)) return answer;
  if (card && isProton(card) && light.state === "on") {
    const { port, killSwitch, p2p, comesBack } = await pc.readProton();
    return { ...answer, more: { port, killSwitch, p2p, comesBack, isSame: port === settings.listen_port } };
  }
  return { ...answer, next: isWaiting ? cards.find(isProton)?.value : undefined };
}

// The names of its cards, one for each kind of protocol.
const isProton = ({ name }) => /^(ProtonVPN( TUN)?|ProTUN)$/i.test(name ?? "");

// qBittorrent remembers a card by its number, and by the name it had. After an update, Proton's old number can belong to another VPN.
// Other VPNs give their card a new name now and then, so this is only about Proton.
const isTaken = (card, { current_interface_name: name }) => Boolean(card) && isProton({ name }) && !isProton(card);

// Its installer goes on by itself after the five are there. Until that's over, you can't open it. An installer can get stuck
// too, so after a quarter of an hour we stop believing it. Did it stop? Then you know right away if it worked.
export async function isProtonComing(stack) {
  if (!stack.protonSince) return false;
  if (await stack.pc.isInstalling()) return Date.now() - stack.protonSince < 15 * 60_000;
  delete stack.protonSince;
  stack.protonFailed = !stack.pc.has("proton");
  return false;
}

// With Proton VPN you don't have to do anything in qBittorrent. It gets the right card, and the same port that Proton has.
// That one changes nearly every time you connect. upnp is the other way to get a port, and the two get in each other's way.
export async function syncProton(stack) {
  if (!stack.qbittorrent || stack.box || !stack.pc.has("proton")) return;
  const now = await readVpn(stack);
  await givePort(stack, now.next ? await pickVpn(stack, now.next) : now);
}

export async function givePort(stack, now) {
  if (!now.more?.port || now.more.isSame) return now;
  await change(stack.qbittorrent, { listen_port: now.more.port, random_port: false, upnp: false });
  await findOthers(stack).catch(() => {}); // the look every minute does it too
  return { ...now, more: { ...now.more, isSame: true } };
}

// Proton VPN is on this PC, and it's closed or behind another window.
export async function openProton({ pc }) {
  const noLuck = new Problem("Couldn't open Proton VPN. Open it from the Start menu.");
  if (!pc.has("proton")) throw noLuck;
  await pc.open("proton").catch((error) => {
    console.error(error.message);
    throw noLuck;
  });
  return {};
}

// From now on qBittorrent only uses this card. When it's gone, everything stops.
// Somebody can have a fixed address in there too, like the one of an old VPN. That one would win, so it goes.
export async function pickVpn(stack, value) {
  const { cards, light, picked, isWaiting } = await readVpn(stack);
  if (!cards.some((card) => card.value === value)) throw new Problem("That VPN is gone. Turn it back on, and it shows up here again.", 400);
  if (light.state !== "on" && !light.paused) stack.hasOldLines = true; // until now they could go around it, or we can't tell
  if (picked === value && isWaiting) await tieTo(stack.qbittorrent, again); // it has that number already. This way it also gets the new name
  await tieTo(stack.qbittorrent, value, { current_interface_address: "" });
  if (stack.hasOldLines) await hangUp(stack);
  await findOthers(stack).catch(() => {}); // the look every minute does it too
  stack.protonFailed = false; // you have one now
  return readVpn(stack);
}

// Was it downloading already? Everybody it was talking to stays on your own line, because another card only counts for new ones.
// A download that stops lets go of everybody. So stop them, and start them again. The ones you stopped yourself stay that way.
// Does qBittorrent close halfway? Then we remember which ones were going, and the look every minute does the rest.
async function hangUp(stack) {
  const { qbittorrent } = stack;
  const before = stack.going ?? []; // from the time that went wrong
  const now = (await ask(qbittorrent, "/api/v2/torrents/info")).filter(({ state }) => !/^(stopped|error|missing)/.test(state));
  const going = (stack.going = [...before, ...now.filter(({ hash }) => !before.some((one) => one.hash === hash))]);
  const tell = (what, some, more) =>
    some.length && ask(qbittorrent, `/api/v2/torrents/${what}`, { method: "POST", form: { hashes: some.map(({ hash }) => hash).join("|"), ...more } });
  const isForced = ({ state }) => state.startsWith("forced"); // you told it to go first, and a normal start would forget that
  try {
    await tell("stop", going);
  } catch (problem) {
    if (problem.what === "closed") stack.going = before; // it never heard that. Next time we look again, because you can stop some yourself
    throw problem;
  }
  await tell("start", going.filter((one) => !isForced(one)));
  await tell("setForceStart", going.filter(isForced), { value: true });
  stack.hasOldLines = false;
  delete stack.going;
}

const tieTo = (qbittorrent, card, more) => change(qbittorrent, { current_network_interface: card, ...more });
const change = (qbittorrent, settings) =>
  ask(qbittorrent, "/api/v2/app/setPreferences", { method: "POST", form: { json: JSON.stringify(settings) } });

// qBittorrent can get stuck, in two ways. Once a minute we look if it is, and then we help.
// Gives back true when all is well: your VPN is on, on a good server, and qBittorrent can reach others.
export async function lookAgain(stack) {
  const { qbittorrent, box, pc } = stack;
  if (!qbittorrent) return;
  await finishLooking(stack);
  const light = box ? box.light() : await checkVpn(qbittorrent, pc);
  if (light.paused) stack.alone = 1; // is your VPN back at the next look? Then one look is enough
  // No VPN in there? Then it talks to others on your own line. You can also pick your VPN in qBittorrent itself, and then it still does.
  if (!box && light.state === "off" && !light.paused) stack.hasOldLines = true;
  // So hang up once there's a VPN in there. Did it stop right after that? Then too, because nothing new gets out.
  if (stack.hasOldLines && (light.state === "on" || light.paused)) await hangUp(stack);
  if (light.state !== "on") return; // not sure that your VPN is on? Then the rest doesn't happen
  const [line, settings] = await Promise.all([ask(qbittorrent, "/api/v2/transfer/info"), ask(qbittorrent, "/api/v2/app/preferences")]);

  // 1. It has no door. After a restart of your PC, it's often there before your VPN is, and on Windows it never looks for its card
  // again. Take that card away and give it back, and it does.
  const isQuiet = line.dl_info_speed === 0; // is something coming in? Then we leave it alone
  const hasNoDoor = isQuiet && !box && line.connection_status === "disconnected";
  // Not noCard, because that one means you never picked.
  if (hasNoDoor) for (const card of [again, settings.current_network_interface]) await tieTo(qbittorrent, card);

  // 2. It has a door, and it knows nobody. That's fine when it started a moment ago, so we look twice. Still nobody after that? Then
  // it can be your VPN that keeps them out, so we only try again every ten minutes.
  stack.alone = isQuiet && settings.dht && line.dht_nodes === 0 ? (stack.alone ?? 0) + 1 : 0;
  const isStuck = stack.alone === 2 || (stack.alone > 0 && stack.alone % 10 === 0);
  if (hasNoDoor || isStuck || stack.isHalfway) await findOthers(stack);
  return !light.note && !hasNoDoor && !stack.alone;
}

const again = "looking-again"; // no card has this name

// Did qBittorrent close right between those two? Then it's still waiting for that made-up card. It does remember the name of the last
// real one.
async function finishLooking({ qbittorrent, box, pc }) {
  if (box) return;
  const { current_network_interface: card, current_interface_name: name } = await ask(qbittorrent, "/api/v2/app/preferences");
  if (card !== again) return;
  const last = (await findVpns(qbittorrent, pc)).find((one) => one.name === name);
  if (last) await tieTo(qbittorrent, last.value);
}

// Did your VPN stop for a moment, or does qBittorrent have another card or port? Then it gets a new door, and it forgets everybody
// it knew. Its globe is green, it says 0 nodes, and nothing comes in until you close it and open it again. That's a mistake in
// qBittorrent. DHT is how it finds others, so that goes off and on. And it asks your sites again who has your movies.
async function findOthers(stack) {
  const { qbittorrent } = stack;
  const { dht } = await ask(qbittorrent, "/api/v2/app/preferences");
  if (dht || stack.isHalfway) {
    stack.isHalfway = true; // does qBittorrent close in between? Then it still gets its DHT back, a minute later
    for (const isOn of [false, true]) await change(qbittorrent, { dht: isOn });
    stack.isHalfway = false;
  }
  await ask(qbittorrent, "/api/v2/torrents/reannounce", { method: "POST", form: { hashes: "all" } });
}

// Everything that isn't finished, by its id. Radarr and Sonarr know these ids too, but in capitals.
let downloads = new Map(); // the last answer
export async function readDownloads(qbittorrent) {
  try {
    const all = await ask(qbittorrent, "/api/v2/torrents/info", { seconds: 4 });
    const before = downloads;
    downloads = new Map(all.filter(isUnfinished).map((one) => {
      const id = one.hash.toUpperCase();
      const state = withoutForce(one);
      return [id, { ...one, state, since: sinceWhen(before.get(id), state) ?? one.last_activity }];
    }));
    // It was coming in, and now qBittorrent doesn't have it anymore. That isn't the same as done. Radarr needs a minute to see it.
    const ids = new Set(all.map(({ hash }) => hash.toUpperCase()));
    for (const [id, one] of before) {
      const isNews = one.state !== "gone";
      if (!ids.has(id) && (isNews || Date.now() / 1000 - one.since < 120)) downloads.set(id, isNews ? { ...one, state: "gone", since: Date.now() / 1000 } : one);
    }
    return downloads;
  } catch {
    return null; // can't tell
  }
}

// All its words for a download that's coming in end with DL, and the ones that are done end with UP. Right after qBittorrent starts,
// or when something is wrong, it has other words. Then how far it is tells.
const isUnfinished = ({ state, progress }) => /DL$|^downloading$/.test(state) || (progress < 1 && !/UP$|^uploading$/.test(state));

// Since when is it doing this? qBittorrent has a clock too, but that one stands still when nothing comes in.
function sinceWhen(before, state) {
  return before && before.state !== state ? Date.now() / 1000 : before?.since;
}

// Did you press Force Start? From then on it says "forced", also when nobody sends anything. So look at the speed.
function withoutForce({ state, dlspeed }) {
  if (state === "forcedMetaDL") return "metaDL";
  if (state === "forcedDL") return dlspeed > 0 ? "downloading" : "stalledDL";
  return state;
}
