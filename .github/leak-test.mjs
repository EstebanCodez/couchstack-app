// Does anything of qBittorrent ever leave by your home line, when it's tied to your VPN? Windows itself writes down every packet
// here, while we do everything that could go wrong. On a real Windows, with the real qBittorrent. Nobody is at the other end: all
// addresses in here are made for examples. It downloads nothing.
import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { promisify } from "node:util";
import { ask, isAwake } from "../server/apps.js";
import * as ours from "../server/qbittorrent.js";
import { windows } from "../server/windows.js";
import { setUpQbittorrent } from "../setup/qbittorrent.js";
import { finish, step, until } from "./on-windows.mjs";

delete process.env.PSModulePath; // GitHub starts this from PowerShell 7, and its list doesn't fit the one that's in Windows
const go = promisify(execFile);
const ps = (words) => go("powershell", ["-NoProfile", "-Command", words], { maxBuffer: 5e7, timeout: 600_000 })
  .then(({ stdout, stderr }) => (stdout + (stderr && `\nRED: ${stderr}`)).trim(), (error) => `RED: ${error.stdout} ${error.stderr}`.trim());
const temp = (name) => path.join(os.tmpdir(), name);

const who = { name: "sam", password: "only-for-this-test" };
const app = { type: "qbittorrent", name: "qBittorrent", address: "http://127.0.0.1:8080", key: "" };
const stack = { qbittorrent: app, pc: { ...windows, has: () => false, cardsUp: () => undefined } };
const me = "198.51.100.2"; // the VPN's address
const set = (settings) => ask(app, "/api/v2/app/setPreferences", { method: "POST", form: { json: JSON.stringify(settings) } });
const post = (where, form) => ask(app, `/api/v2/torrents/${where}`, { method: "POST", form }).catch(() => {});

// A VPN that leads nowhere. It has a way to everywhere, like a real one. But Windows likes your home line better, and that's how it is
// when only some programs use the VPN.
const wireguard = `${process.env.ProgramFiles}\\WireGuard\\wireguard.exe`;
const isOn = async () => (await ps(`[bool](Get-NetIPAddress -IPAddress ${me} -ErrorAction SilentlyContinue)`)) === "True";
async function up() {
  await ps(`& '${wireguard}' /installtunnelservice '${temp("HomeVPN.conf")}'`);
  await until("the VPN on", isOn);
  await ps("New-NetRoute -InterfaceAlias HomeVPN -DestinationPrefix 0.0.0.0/0 -RouteMetric 5000 -PolicyStore ActiveStore; New-NetRoute -InterfaceAlias HomeVPN -DestinationPrefix ::/0 -RouteMetric 5000 -PolicyStore ActiveStore");
}
const down = () => ps(`& '${wireguard}' /uninstalltunnelservice HomeVPN`);
const isGone = () => until("the VPN off", async () => !(await isOn()));

// A small pretend torrent, with a site to ask, and a website that has the file. Once by number, once by name, once on the new internet.
const write = (one) => {
  if (Buffer.isBuffer(one)) return Buffer.concat([Buffer.from(`${one.length}:`), one]);
  if (typeof one === "string") return write(Buffer.from(one));
  if (typeof one === "number") return Buffer.from(`i${one}e`);
  if (Array.isArray(one)) return Buffer.concat([Buffer.from("l"), ...one.map(write), Buffer.from("e")]);
  return Buffer.concat([Buffer.from("d"), ...Object.keys(one).sort().flatMap((key) => [write(key), write(one[key])]), Buffer.from("e")]);
};
const hosts = (port, file = "") => ["192.0.2.1", "site.leak-test.example", "[2001:db8:2::1]", `site${count}.leak-test.invalid`].map((host) => `http://${host}:${port}/${file}`);
let count = 0;
async function addOne() {
  const name = `pretend-${++count}.bin`;
  const data = Buffer.alloc(65536, count);
  const info = { length: data.length, name, "piece length": 65536, pieces: createHash("sha1").update(data).digest() };
  const sites = [...hosts(7080, "announce"), "udp://192.0.2.1:7081/announce", "udp://[2001:db8:2::1]:7081/announce"];
  const form = new FormData();
  form.set("torrents", new Blob([write({ announce: sites[0], "announce-list": sites.map((one) => [one]), info, "url-list": hosts(7090, name) })]), `${name}.torrent`);
  const reply = await fetch(`${app.address}/api/v2/torrents/add`, { method: "POST", headers: { Authorization: `Bearer ${app.key}` }, body: form });
  if (!reply.ok) throw new Error(`It didn't take the torrent: ${reply.status}`);
}
// Everything that makes qBittorrent talk, and our own switch in between.
async function poke() {
  await addOne();
  await set({ dht: false, upnp: false, lsd: false });
  await set({ dht: true, upnp: true, lsd: true });
  await post("reannounce", { hashes: "all" });
  const hashes = (await ask(app, "/api/v2/torrents/info")).map((one) => one.hash).join("|");
  await post("addPeers", { hashes, peers: "192.0.2.50:6881|192.0.2.51:6882|[2001:db8:2::50]:6881" });
}

// What Windows saw go out while the job ran. Every packet has the address it came from, and the card it was on.
const nameCards = (list) => Object.fromEntries(list.flatMap((one) => one.Components ?? [one]).map((one) => [one.Id, one.Name]));
async function watch(job, seconds = 12) {
  await ps(`pktmon stop; pktmon filter remove; pktmon filter add four -i 192.0.2.0/24; pktmon filter add six -i 2001:db8:2::/48; pktmon filter add names -p 53; pktmon filter add router -p 5351; pktmon filter add home -i 239.192.152.143; pktmon start --capture --comp nics --pkt-size 0 --file-name '${temp("seen.etl")}'`);
  await job();
  await wait(seconds * 1000);
  const cards = nameCards(JSON.parse(await ps("pktmon list --json")));
  await ps(`pktmon stop; pktmon etl2txt '${temp("seen.etl")}' --out '${temp("seen.txt")}'`);
  const raw = readFileSync(temp("seen.txt"));
  const text = raw.toString(raw[0] === 0xff ? "utf16le" : "utf8"); // Windows writes two bytes for every letter
  const seen = {}, names = {};
  let card, home = 0, all = 0;
  for (const line of text.split("\n")) {
    card = /Component (\d+)/.exec(line)?.[1] ?? card;
    const [, from, to, port] = /([\da-f.:]+)\.\d+ > ([\da-f.:]+)\.(\d+):/i.exec(line) ?? [];
    if (!from) continue;
    const name = /([\w-]+\.leak-test\.invalid)/.exec(line)?.[1];
    if (port === "53") {
      if (name) names[`${name} by ${cards[card] ?? card}`] = (names[`${name} by ${cards[card] ?? card}`] ?? 0) + 1;
      continue;
    }
    if (!/^(192\.0\.2\.|2001:db8:2:|239\.)/.test(to) && port !== "5351") continue; // an answer, and that comes in
    all++;
    const isVpn = [me, "2001:db8:9::2"].includes(from) && /wireguard|^undefined$/i.test(String(cards[card]));
    if (!isVpn) home++;
    const what = { 7090: "website", 7080: "site", 7081: "site (udp)", 7001: "DHT", 5351: "router", 6771: "home network" }[port] ?? "others";
    const key = `${isVpn ? "VPN" : `HOME (${cards[card] ?? card})`} from ${from}`;
    (seen[key] ??= {})[what] = (seen[key][what] ?? 0) + 1;
  }
  return { home, all, text, said: `${JSON.stringify(seen)}${Object.keys(names).length ? `, and Windows looked up ${new Set(Object.keys(names).map((one) => one.split(" ")[0])).size} names of sites by your home line` : ""}` };
}
const safe = async (job, seconds) => {
  const { home, said } = await watch(job, seconds);
  if (home) throw new Error(`Something left by your home line: ${said}`);
  return `nothing by your home line. Seen: ${said}`;
};

await step("our settings are there before the program is, like in setup", () => windows.writeFirstSettings(who, ours.noCard, os.tmpdir(), true));
await step("the two programs", () => ps("winget install qBittorrent.qBittorrent WireGuard.WireGuard --exact --source winget --silent --accept-package-agreements --accept-source-agreements --disable-interactivity | Select-Object -Last 2"));
await step("a qBittorrent like ours, and a home line with the new internet too", async () => {
  await windows.open("qbittorrent"); // like somebody who can't wait for the rest
  await until("qBittorrent awake", () => isAwake(app));
  await setUpQbittorrent(app, who);
  const { current_network_interface: now } = await ask(app, "/api/v2/app/preferences");
  if (now !== ours.noCard) throw new Error(`It starts with card "${now}"`);
  const { privateKey, publicKey } = generateKeyPairSync("x25519"); // made up here, and only for this test
  const mine = privateKey.export({ type: "pkcs8", format: "der" }).subarray(-32).toString("base64");
  const theirs = publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("base64");
  writeFileSync(temp("HomeVPN.conf"), `[Interface]\r\nPrivateKey = ${mine}\r\nAddress = ${me}/32, 2001:db8:9::2/128\r\nTable = off\r\n[Peer]\r\nPublicKey = ${theirs}\r\nAllowedIPs = 0.0.0.0/0, ::/0\r\nEndpoint = 127.0.0.1:51999\r\n`);
  appendFileSync("C:\\Windows\\System32\\drivers\\etc\\hosts", "\r\n192.0.2.9 site.leak-test.example\r\n");
  const line = await ps(`$card = (Get-NetRoute -DestinationPrefix 0.0.0.0/0 | Sort-Object RouteMetric | Select-Object -First 1).InterfaceAlias; New-NetIPAddress -InterfaceAlias $card -IPAddress 2001:db8:1::2 -PrefixLength 64 | Out-Null; New-NetRoute -InterfaceAlias $card -DestinationPrefix 2001:db8:2::/48 -NextHop 2001:db8:1::1 | Out-Null; New-NetNeighbor -InterfaceAlias $card -IPAddress 2001:db8:1::1 -LinkLayerAddress 02-00-00-00-00-01 -State Permanent | Out-Null; $card`);
  const build = await ask(app, "/api/v2/app/buildInfo");
  return `${await (await fetch(`${app.address}/api/v2/app/version`, { headers: { Authorization: `Bearer ${app.key}` } })).text()}, libtorrent ${build.libtorrent}. Home line: ${line}`;
});
await step("nobody picked a VPN yet, and everything that makes it talk", () => safe(async () => { await set({ dht_bootstrap_nodes: "192.0.2.1:7001,[2001:db8:2::1]:7001", lsd: true, upnp: true }); await poke(); }));
await step("the VPN goes on", up);
// Without this one, the rest says nothing. Here we do want to see your home line.
await step("does Windows see it, when qBittorrent may use everything?", async () => {
  await set({ current_network_interface: "" });
  const { home, text, said } = await watch(poke);
  const lines = text.split("\n").filter((line) => / > /.test(line));
  if (!home) throw new Error(`It sees nothing, so this test is worth nothing. ${said} ${lines.length} lines, like ${lines.slice(0, 3).join(" ")}`);
  return `${said}. A line looks like this: ${lines[0]}`;
});
const pick = async () => ours.pickVpn(stack, (await ours.readVpn(stack)).cards.find((one) => one.name === "HomeVPN").value);
let card;
// Somebody who was downloading before there was a VPN. The other one is on this PC too, at the address of its home line.
const lines = async () => (await ps('Get-NetTCPConnection -OwningProcess (Get-Process qbittorrent).Id -State Established, SynSent -ErrorAction SilentlyContinue | ForEach-Object { "$($_.LocalAddress) $($_.State) $($_.RemoteAddress):$($_.RemotePort)" }')).split(/\r?\n/).filter((one) => one && !/^(127\.|::1 )/.test(one));
// Our torrents only know addresses that don't exist, and one friend at door 6999. So a line to a real website is qBittorrent itself:
// it asks for a newer version, and for the list of which address is in which country. That's no download.
const isDownload = (one) => !/ [\da-f.:\[\]]+:443$/i.test(one) || / (192\.0\.2\.|\[?2001:db8:)/i.test(one);
const itsOwn = ["www.qbittorrent.org", "download.db-ip.com", "qbittorrent.github.io"];
const fromHome = (list) => list.filter((one) => ![me, "2001:db8:9::2"].includes(one.split(" ")[0]));
await step("you were downloading already, and then you pick your VPN: it hangs up on everybody", async () => {
  const friends = new Set();
  const friend = net.createServer((line) => {
    friends.add(line);
    line.on("error", () => {}).on("close", () => friends.delete(line));
    line.once("data", (hello) => line.write(Buffer.concat([hello.subarray(0, 48), Buffer.from("-XX0001-abcdefghijkl"), Buffer.from([0, 0, 0, 2, 5, 255])])));
  }).listen(6999, "0.0.0.0");
  const home = await ps(`(Get-NetIPAddress -AddressFamily IPv4 -InterfaceAlias (Get-NetRoute -DestinationPrefix 0.0.0.0/0 | Sort-Object RouteMetric | Select-Object -First 1).InterfaceAlias | Select-Object -First 1).IPAddress`);
  const hashes = (await ask(app, "/api/v2/torrents/info")).map((one) => one.hash).join("|");
  await post("addPeers", { hashes, peers: `${home}:6999` });
  await until("a friend", () => friends.size > 0, 30);
  const before = fromHome(await lines());
  const olds = [...friends];
  await pick();
  const since = Date.now();
  const age = () => `${((Date.now() - since) / 1000).toFixed(1)} s`;
  await until("everybody gone", () => olds.every((one) => one.destroyed), 10);
  const gone = age();
  // Sites that never answer: Windows keeps trying those for 21 seconds. Nobody is there, so nobody hears it. Somebody who did answer has to be gone.
  const story = [];
  let left;
  while ((left = fromHome(await lines())).some(isDownload)) {
    const bad = left.filter((one) => isDownload(one) && / Established /.test(one));
    if (bad.length) throw new Error(`Still from home after ${age()}: ${bad.join(", ")}`);
    story.push(`${age()}: ${left.join(", ")}`);
    if (Date.now() - since > 40_000) throw new Error(`It keeps trying from home. ${story.at(-1)}`);
    await wait(1000);
  }
  const clean = age();
  const names = JSON.parse(await ps(`ConvertTo-Json -Compress @(${itsOwn.map((name) => `'${name}'`).join(",")} | ForEach-Object { $name = $_; Resolve-DnsName $name -Type A -ErrorAction SilentlyContinue | Where-Object IPAddress | ForEach-Object { "$name $($_.IPAddress)" } })`) || "[]");
  const own = left.map((one) => { const to = one.split(" ")[2]; return `${to} ${names.find((name) => to.startsWith(`${name.split(" ")[1]}:`))?.split(" ")[0] ?? "?"}`; });
  friend.close();
  for (const one of friends) one.destroy();
  return `before: ${before.join(", ")}. The friend was gone after ${gone}, and every download from home after ${clean}. In between: ${story[0] ?? "nothing"}. Its own websites, no downloads: ${own.join(", ") || "none"}`;
});
await step("your VPN is on and picked", async () => {
  card = (await ask(app, "/api/v2/app/preferences")).current_network_interface;
  await wait(20_000); // what it started before may still be on its way
  return safe(poke);
});
await step("all IPv4 addresses, in its own settings: our light says it, and your pick repairs it", async () => {
  await set({ current_interface_address: "0.0.0.0" });
  const light = await ours.checkVpn(app, stack.pc);
  const { said } = await watch(poke);
  await pick();
  const after = await ours.checkVpn(app, stack.pc);
  if (light.state === "on" || after.state !== "on") throw new Error(`The light said ${light.name}, and then ${after.name}`);
  await wait(5000);
  return `the light: ${light.name}, and then ${after.name}. With that setting: ${said.slice(0, 500)}. After: ${await safe(poke)}`;
});
await step("our own fix, ten times", () => safe(async () => {
  for (let i = 0; i < 10; i++) {
    stack.isHalfway = true;
    await ours.lookAgain(stack);
  }
}));
await step("the VPN goes off", () => safe(async () => { await down(); await isGone(); await ours.lookAgain(stack); }));
await step("the VPN is off, and everything that makes it talk", () => safe(poke));
await step("the VPN is off, and other settings change", () => safe(async () => { await set({ listen_port: 40007, max_connec: 400 }); await poke(); }));
await step("the VPN is off, and its card goes away and comes back in the settings", () => safe(async () => {
  for (const one of ["looking-again", card]) {
    await set({ current_network_interface: one });
    await poke();
  }
}));
await step("the VPN drops five times, right while it's busy", () => safe(async () => {
  for (let i = 0; i < 5; i++) {
    await up();
    const busy = (async () => { for (let j = 0; j < 12; j++) await poke(); })();
    await wait(300 * i);
    await down();
    await busy;
    await isGone();
  }
}));
await step("qBittorrent starts while the VPN is off", () => safe(async () => {
  await ask(app, "/api/v2/app/shutdown", { method: "POST", form: {} });
  await until("qBittorrent closed", async () => !(await ps("(Get-Process qbittorrent -ErrorAction SilentlyContinue).Id")));
  await windows.open("qbittorrent");
  await until("qBittorrent awake", () => isAwake(app));
  await poke();
}));
await step("the VPN comes back, and our app helps", () => safe(async () => {
  await up();
  stack.alone = 1;
  await ours.lookAgain(stack);
  await poke();
}));
await step("and once more: would Windows have seen it?", async () => {
  await set({ current_network_interface: "" });
  const { home, said } = await watch(poke);
  if (!home) throw new Error(`No. So this test is worth nothing. ${said}`);
  return said;
});
finish();
