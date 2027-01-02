// Your VPN stops for a moment, or it comes on after qBittorrent. Do your downloads come back? On a real Windows, with the real
// qBittorrent, and a VPN that leads nowhere. The others on the line are pretend ones, on this same PC. It downloads nothing.
import assert from "node:assert/strict";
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
const me = "203.0.113.2"; // an address for examples. It belongs to nobody. The VPN gets it, and the others are behind it too
let door = 40001;

// The others. One that you ask first, and one that you hear about from the first. And a site, that counts who asks.
const nameOf = (port) => createHash("sha1").update(`node ${port}`).digest();
const write = (one) => {
  if (Buffer.isBuffer(one)) return Buffer.concat([Buffer.from(`${one.length}:`), one]);
  if (typeof one === "string") return write(Buffer.from(one));
  return Buffer.concat([Buffer.from("d"), ...Object.keys(one).sort().flatMap((key) => [write(key), write(one[key])]), Buffer.from("e")]);
};
const where = Buffer.concat([nameOf(7002), Buffer.from(me.split(".").map(Number)), Buffer.from([7002 >> 8, 7002 & 255])]);
function openNode(port) {
  const line = dgram.createSocket("udp4");
  line.on("message", (words, from) => {
    const text = words.toString("latin1");
    const [, what] = /1:q\d+:(ping|find_node|get_peers|announce_peer|sample_infohashes)/.exec(text) ?? [];
    const length = Number(/1:t(\d+):/.exec(text)?.[1]);
    if (!what || !length) return;
    const start = text.lastIndexOf(`1:t${length}:`) + `1:t${length}:`.length;
    const answer = { id: nameOf(port), ...(what !== "ping" && { nodes: where }), ...(what === "get_peers" && { token: "aa" }) };
    line.send(write({ t: words.subarray(start, start + length), y: "r", r: answer }), from.port, from.address);
  });
  return new Promise((done, stop) => line.on("error", stop).bind(port, me, () => done(line)));
}
let asked = 0;
function openSite() {
  const site = http.createServer((question, reply) => {
    asked++;
    reply.end("d8:intervali1800e5:peers0:e");
  });
  return new Promise((done, stop) => site.on("error", stop).listen(7080, me, () => done(site)));
}
let open = [];
// The address went away with the VPN, so they start over when it's back.
async function others() {
  for (const one of open) one.close();
  open = [];
  for (const start of [() => openNode(7001), () => openNode(7002), openSite]) open.push(await until("the others", start, 20));
}
// Somebody from outside comes in. That makes the globe green.
const knock = () => new Promise((done) => {
  const line = net.connect({ port: door, host: me, localAddress: me }, () => {
    line.write(Buffer.concat([Buffer.from([19]), Buffer.from("BitTorrent protocol"), Buffer.alloc(8), Buffer.alloc(20, 7), Buffer.from("-XX0001-abcdefghijkl")]));
    setTimeout(() => line.destroy(), 500);
  });
  line.on("error", (error) => done(error.message)).on("close", () => done("in"));
});

const set = (settings) => ask(app, "/api/v2/app/setPreferences", { method: "POST", form: { json: JSON.stringify(settings) } });
const look = async () => {
  const { connection_status: line, dht_nodes: nodes } = await ask(app, "/api/v2/transfer/info");
  return { line, nodes, toString: () => `${line}, ${nodes} nodes` };
};
const knowsSomebody = async () => (await look()).nodes > 0;
// How long something takes.
const timed = async (what, test, seconds) => {
  const start = Date.now();
  await until(what, test, seconds).catch(async (error) => { throw new Error(`${error.message} It says: ${await look()}`); });
  return `${what} after ${Math.round((Date.now() - start) / 1000)} s`;
};

// A VPN without a company behind it.
const wireguard = `${process.env.ProgramFiles}\\WireGuard\\wireguard.exe`;
const file = path.join(os.tmpdir(), "HomeVPN.conf");
const isOn = async () => (await ps(`[bool](Get-NetIPAddress -IPAddress ${me} -ErrorAction SilentlyContinue)`)) === "True";
async function up() {
  await ps(`& '${wireguard}' /installtunnelservice '${file}'`);
  await until("the VPN on", isOn);
  await others();
}
async function down() {
  await ps(`& '${wireguard}' /uninstalltunnelservice HomeVPN`);
  await until("the VPN off", async () => (await ps("(Get-NetAdapter -Name HomeVPN -IncludeHidden -ErrorAction SilentlyContinue).Status")) === "" && !(await isOn()));
}

await step("the two programs", () => ps("winget install qBittorrent.qBittorrent WireGuard.WireGuard --exact --source winget --silent --accept-package-agreements --accept-source-agreements --disable-interactivity | Select-Object -Last 2"));
await step("a qBittorrent like ours, that waits for a VPN", async () => {
  await windows.writeFirstSettings(who, ours.noCard, os.tmpdir());
  await windows.open("qbittorrent");
  await until("qBittorrent awake", () => isAwake(app));
  await setUpQbittorrent(app, who);
  await set({ dht_bootstrap_nodes: `${me}:7001`, listen_port: door, lsd: false, upnp: false });
  const { privateKey, publicKey } = generateKeyPairSync("x25519"); // made up here, and only for this test
  const mine = privateKey.export({ type: "pkcs8", format: "der" }).subarray(-32).toString("base64");
  const theirs = publicKey.export({ type: "spki", format: "der" }).subarray(-32).toString("base64");
  writeFileSync(file, `[Interface]\r\nPrivateKey = ${mine}\r\nAddress = ${me}/32\r\n[Peer]\r\nPublicKey = ${theirs}\r\nAllowedIPs = 203.0.113.0/24\r\nEndpoint = 127.0.0.1:51999\r\n`);
  await ask(app, "/api/v2/torrents/add", { method: "POST", form: { urls: `magnet:?xt=urn:btih:${"1".repeat(40)}&dn=pretend&tr=http://${me}:7080/announce` } });
  return `libtorrent ${(await ask(app, "/api/v2/app/buildInfo")).libtorrent}`;
});
await step("the VPN is on, and you pick it on our page", async () => {
  await up();
  await ours.pickVpn(stack, (await ours.readVpn(stack)).cards.find((one) => one.name === "HomeVPN").value);
  const found = await timed("somebody it knows", knowsSomebody, 30);
  return `${found}. Somebody comes ${await knock()}. ${await timed("a green globe", async () => (await look()).line === "connected", 15)}. ${await look()}`;
});
await step("the VPN stops for a few seconds, and qBittorrent doesn't look again by itself", async () => {
  await down();
  await wait(5000);
  const off = await look();
  await up();
  await wait(20_000);
  const said = `off: ${off}. On again: ${await look()}. Somebody comes ${await knock()}`;
  await wait(4000);
  const now = await look();
  assert.equal(now.nodes, 0, `${said}. ${now}. So it isn't broken anymore?`);
  return `${said}. ${now}`;
});
await step("our app looks twice, and then it's awake again", async () => {
  const before = asked;
  await ours.lookAgain(stack);
  await ours.lookAgain(stack); // server.js does this once a minute
  const found = await timed("somebody it knows", knowsSomebody, 30);
  await until("a question to the site", () => asked > before, 20);
  return `${found}. The site heard from it ${asked - before}x`;
});
await step("the VPN gives you another port, and our app passes it on", async () => {
  const before = asked;
  door = 40002;
  await ours.givePort(stack, { more: { port: door } });
  await wait(6000);
  const found = await timed("somebody it knows", knowsSomebody, 30);
  return `${found}. The site heard from it ${asked - before}x. Somebody comes ${await knock()}`;
});
await step("only the port, like you would in its own window: then it forgets everybody", async () => {
  door = 40003;
  await set({ listen_port: door });
  await wait(20_000);
  return String(await look());
});
await step("after a restart of your PC: qBittorrent first, and then the VPN", async () => {
  await ask(app, "/api/v2/app/shutdown", { method: "POST", form: {} });
  await until("qBittorrent closed", async () => !(await ps("(Get-Process qbittorrent -ErrorAction SilentlyContinue).Id")));
  await down();
  await windows.open("qbittorrent");
  await until("qBittorrent awake", () => isAwake(app));
  await wait(10_000);
  stack.alone = 0;
  await ours.lookAgain(stack);
  await up();
  await wait(20_000);
  return String(await look());
});
await step("our app looks: it gets its door back, and finds the others", async () => {
  await ours.lookAgain(stack);
  const first = await timed("a door", async () => (await look()).line !== "disconnected", 30);
  await wait(6000);
  const one = await look();
  if (one.nodes === 0) await ours.lookAgain(stack);
  return `${first}, ${one}. ${await timed("somebody it knows", knowsSomebody, 30)}`;
});
finish();
