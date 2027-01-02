// Your VPN stops for a moment, or it comes on after qBittorrent. Does your download come back? On a real Windows, with the real
// qBittorrent and a VPN that leads nowhere. The others on the line are pretend ones, on this same PC. It downloads nothing.
import { execFile } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import dgram from "node:dgram";
import { writeFileSync } from "node:fs";
import http from "node:http";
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

// Not the one that on-windows.mjs has, because that one holds up everything else. And then the others don't answer.
delete process.env.PSModulePath; // GitHub starts this from PowerShell 7, and its list doesn't fit the one that's in Windows
const go = promisify(execFile);
const ps = (words) => go("powershell", ["-NoProfile", "-Command", words], { maxBuffer: 5e7, timeout: 600_000 })
  .then(({ stdout, stderr }) => (stdout + (stderr && `\nRED: ${stderr}`)).trim(), (error) => `RED: ${error.stdout} ${error.stderr}`.trim());

const who = { name: "sam", password: "only-for-this-test" };
const app = { type: "qbittorrent", name: "qBittorrent", address: "http://127.0.0.1:8080", key: "" };
const stack = { qbittorrent: app, pc: { ...windows, has: () => false, cardsUp: () => undefined } };
const [me, others] = ["203.0.113.2", "203.0.113.1"]; // addresses for examples. They belong to nobody
const door = 40001;

// The others. One that you ask first, and one that you hear about from the first. And a tracker, that writes down who asks.
const nameOf = (port) => createHash("sha1").update(`node ${port}`).digest();
const write = (one) => {
  if (Buffer.isBuffer(one)) return Buffer.concat([Buffer.from(`${one.length}:`), one]);
  if (typeof one === "string") return write(Buffer.from(one));
  return Buffer.concat([Buffer.from("d"), ...Object.keys(one).sort().flatMap((key) => [write(key), write(one[key])]), Buffer.from("e")]);
};
const where = Buffer.concat([nameOf(7002), Buffer.from(others.split(".").map(Number)), Buffer.from([7002 >> 8, 7002 & 255])]);
let questions = 0;
function openDht(port) {
  const line = dgram.createSocket("udp4");
  line.on("message", (words, from) => {
    const text = words.toString("latin1");
    const [, what] = /1:q\d+:(ping|find_node|get_peers|announce_peer|sample_infohashes)/.exec(text) ?? [];
    const length = Number(/1:t(\d+):/.exec(text)?.[1]);
    if (!what || !length) return;
    questions++;
    const start = text.lastIndexOf(`1:t${length}:`) + `1:t${length}:`.length;
    const answer = { id: nameOf(port), ...(what !== "ping" && { nodes: where }), ...(what === "get_peers" && { token: "aa" }) };
    line.send(write({ t: words.subarray(start, start + length), y: "r", r: answer }), from.port, from.address);
  });
  return new Promise((done, stop) => line.on("error", stop).bind(port, others, done));
}
const asked = [];
const tracker = http.createServer((question, reply) => {
  asked.push(Date.now());
  reply.end("d8:intervali1800e5:peers0:e");
});
// Somebody from outside comes in. That makes the globe green.
const knock = () => new Promise((done) => {
  const line = net.connect({ port: door, host: me, localAddress: others }, () => {
    line.write(Buffer.concat([Buffer.from([19]), Buffer.from("BitTorrent protocol"), Buffer.alloc(8), Buffer.alloc(20, 7), Buffer.from("-XX0001-abcdefghijkl")]));
    setTimeout(() => line.destroy(), 500);
  });
  line.on("error", (error) => done(error.message)).on("close", () => done("in"));
});

const set = (settings) => ask(app, "/api/v2/app/setPreferences", { method: "POST", form: { json: JSON.stringify(settings) } });
const look = async () => {
  const { connection_status: line, dht_nodes: nodes } = await ask(app, "/api/v2/transfer/info");
  return `${line} ${nodes}`;
};
const follow = async (seconds, every = 5) => {
  const seen = [];
  const start = Date.now();
  for (let s = 0; s <= seconds; s += every) {
    const now = await look().catch((error) => error.message);
    if (seen.at(-1)?.now !== now) seen.push({ now, at: Math.round((Date.now() - start) / 1000) });
    await wait(every * 1000);
  }
  return seen.map(({ now, at }) => `${at}s ${now}`).join(", ");
};
const doors = async () => (await ps(`$id = (Get-Process qbittorrent).Id; (Get-NetTCPConnection -State Listen -OwningProcess $id | ForEach-Object { "tcp $($_.LocalAddress):$($_.LocalPort)" }) + (Get-NetUDPEndpoint -OwningProcess $id | ForEach-Object { "udp $($_.LocalAddress):$($_.LocalPort)" })`)).replace(/\s+/g, " ");
const since = async (job) => {
  const before = asked.length;
  const said = await job();
  return `${said}. Tracker asked: ${asked.length - before}x. Doors: ${await doors()}`;
};

// A VPN without a company behind it.
const wireguard = `${process.env.ProgramFiles}\\WireGuard\\wireguard.exe`;
const file = path.join(os.tmpdir(), "HomeVPN.conf");
const isOn = async () => (await ps(`[bool](Get-NetIPAddress -IPAddress ${me} -ErrorAction SilentlyContinue)`)) === "True";
async function up() {
  await ps(`& '${wireguard}' /installtunnelservice '${file}'`);
  await until("the VPN on", isOn);
}
async function down() {
  await ps(`& '${wireguard}' /uninstalltunnelservice HomeVPN`);
  await until("the VPN off", async () => (await ps("(Get-NetAdapter -Name HomeVPN -IncludeHidden -ErrorAction SilentlyContinue).Status")) === "" && !(await isOn()));
}
const blink = async (seconds) => {
  await down();
  await wait(seconds * 1000);
  const off = await look();
  await up();
  return `off: ${off}`;
};
const away = async (card) => {
  await set({ current_network_interface: "looking-again" });
  await set({ current_network_interface: card });
};
const dht = async () => {
  await set({ dht: false });
  await set({ dht: true });
};

let card;
await step("the two programs", () => ps("winget install qBittorrent.qBittorrent WireGuard.WireGuard --exact --source winget --silent --accept-package-agreements --accept-source-agreements --disable-interactivity | Select-Object -Last 2"));
await step("the others", async () => {
  const said = await ps(`New-NetIPAddress -InterfaceAlias 'Loopback Pseudo-Interface 1' -IPAddress ${others} -PrefixLength 32 -SkipAsSource $true | Out-Null`);
  await wait(4000);
  await openDht(7001);
  await openDht(7002);
  await new Promise((done) => tracker.listen(7080, others, done));
  return said;
});
await step("a qBittorrent like ours", async () => {
  await windows.writeFirstSettings(who, ours.noCard, os.tmpdir());
  await windows.open("qbittorrent");
  await until("qBittorrent awake", () => isAwake(app));
  await setUpQbittorrent(app, who);
  await set({ dht_bootstrap_nodes: `${others}:7001`, listen_port: door, lsd: false, upnp: false });
  const { privateKey, publicKey } = generateKeyPairSync("x25519"); // made up here, and only for this test
  const mine = privateKey.export({ type: "pkcs8", format: "der" }).subarray(-32).toString("base64");
  const theirs = publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("base64");
  writeFileSync(file, `[Interface]\r\nPrivateKey = ${mine}\r\nAddress = ${me}/32\r\n[Peer]\r\nPublicKey = ${theirs}\r\nAllowedIPs = 203.0.113.0/24\r\nEndpoint = 127.0.0.1:51999\r\n`);
  return `${await (await ask(app, "/api/v2/app/buildInfo")).libtorrent}, dht ${(await ask(app, "/api/v2/app/preferences")).dht}`;
});
await step("the VPN is on, and you pick it", async () => {
  await up();
  card = (await ask(app, "/api/v2/app/networkInterfaceList")).find((one) => one.name === "HomeVPN").value;
  await set({ current_network_interface: card });
  await ask(app, "/api/v2/torrents/add", { method: "POST", form: { urls: `magnet:?xt=urn:btih:${"1".repeat(40)}&dn=pretend&tr=http://${others}:7080/announce` } });
  const first = await since(() => follow(15));
  return `${first}. Knock: ${await knock()}. Then ${await look()}. Questions: ${questions}`;
});
await step("DHT off and on, so we know if it can find the others at all", async () => {
  await dht();
  return since(() => follow(15));
});
await step("the VPN stops for 5 seconds", () => since(async () => `${await blink(5)}, then ${await follow(40)}. Knock: ${await knock()}. Then ${await look()}`));
await step("only the card away and back", () => since(async () => { await away(card); return follow(15); }));
await step("only DHT off and on", () => since(async () => { await dht(); return follow(15); }));
await step("the VPN stops for a minute", () => since(async () => `${await blink(60)}, then ${await follow(20)}`));
await step("only DHT off and on, without the card", () => since(async () => { await dht(); return follow(15); }));
await step("after a restart of your PC: qBittorrent first, and then the VPN", async () => {
  await ask(app, "/api/v2/app/shutdown", { method: "POST", form: {} });
  await until("qBittorrent closed", async () => !(await ps("(Get-Process qbittorrent -ErrorAction SilentlyContinue).Id")));
  await down();
  await windows.open("qbittorrent");
  await until("qBittorrent awake", () => isAwake(app));
  await wait(10_000);
  await up();
  return since(() => follow(30));
});
await step("DHT alone", () => since(async () => { await dht(); return follow(10); }));
await step("the card away and back", () => since(async () => { await away(card); return follow(10); }));
await step("and then DHT", () => since(async () => { await dht(); return follow(10); }));
await step("and ask the trackers", () => since(async () => { await ask(app, "/api/v2/torrents/reannounce", { method: "POST", form: { hashes: "all" } }); return follow(5); }));
finish();
