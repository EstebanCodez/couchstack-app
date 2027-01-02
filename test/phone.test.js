import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { startAll } from "../fakes/all.js";
import { homeAddresses } from "../server/homes.js";

// A pretend phone. It opens the link from the QR code, and it keeps its cookies like a real one.
function makePhone(link, cookie = "other=1") {
  const { origin, hash } = new URL(link);
  const code = new URLSearchParams(hash.slice(1)).get("code");
  const ask = async (path, send, headers) => {
    const reply = await fetch(origin + path, {
      method: send ? "POST" : "GET",
      headers: { "Content-Type": "application/json", Cookie: cookie, ...headers },
      body: send && JSON.stringify(send),
    });
    const note = reply.headers.get("set-cookie");
    if (note) cookie = `other=1; ${note.split(";")[0]}`; // Jellyfin on the same PC can have a cookie too
    return { number: reply.status, answer: await reply.json(), note };
  };
  const pair = (mine = code, headers) => ask("/api/pair", { code: mine }, headers);
  return { origin, code, ask, pair, cookies: () => cookie };
}

// The whole way in: a code on the PC, a tap on the phone, and Yes or No on the PC.
async function addPhone(ask, yes = true, name = "Living room phone") {
  const { answer: codes } = await ask("/api/phones/add", {});
  const phone = makePhone(codes[0].link);
  await phone.pair();
  await ask("/api/phones/answer", { yes, name });
  return phone;
}

const isShut = (origin) => assert.rejects(fetch(origin), "nobody should answer here");
const saysWhy = (await readFile(new URL("../server/phone.js", import.meta.url), "utf8")).includes("goodbye");

test("from the code to the couch", async (t) => {
  const opened = t.mock.method(net.Server.prototype, "listen");
  const { ask, world } = await startAll(t);
  assert.equal(opened.mock.calls.at(-1).arguments[1], "127.0.0.1", "your own page is for this PC, and not for the whole Wi-Fi");
  const { answer: codes } = await ask("/api/phones/add", {});
  assert.equal(opened.mock.calls.at(-1).arguments[1], "0.0.0.0", "with nothing there, it opens for IPv6 too, and that can be the whole internet");
  assert.equal(codes[0].name, "Wi-Fi");
  assert.match(codes[0].link, /^http:\/\/127\.0\.0\.1:\d+\/pair\.html#code=[\w-]{22}$/);

  const phone = makePhone(codes[0].link);
  assert.equal((await fetch(`${phone.origin}/pair.html`)).status, 200);
  assert.equal((await phone.ask("/api/status")).number, 401);

  const { note } = await phone.pair();
  assert.match(note, /^remote=[\w-]{43}; HttpOnly; SameSite=Strict; Path=\/; Max-Age=15552000$/);
  assert.deepEqual((await phone.ask("/api/pair")).answer, { allowed: false });
  assert.equal((await phone.ask("/api/status")).number, 401, "nobody clicked Yes yet");

  assert.equal((await ask("/api/phones")).answer.waiting, true);
  await ask("/api/phones/answer", { yes: true, name: " Living room phone " });
  assert.deepEqual((await phone.ask("/api/pair")).answer, { allowed: true });

  assert.equal((await phone.ask("/api/status")).number, 200);
  assert.ok((await phone.ask("/api/search?q=phantom")).answer.found.length > 0);
  assert.equal((await phone.ask("/api/seasons?show=170551")).number, 200);
  assert.equal((await phone.ask("/api/add", { kind: "movie", number: 653 })).number, 200);
  assert.equal(world.list.length, 1);
  assert.deepEqual((await ask("/api/phones")).answer.list.map((one) => one.name), ["Living room phone"]);
});

test("the same movie from your PC and your phone at the same moment: one gets it, the other hears why not", async (t) => {
  const { ask, world } = await startAll(t);
  const phone = await addPhone(ask);
  const nosferatu = { kind: "movie", number: 653 };
  world.isSlow = true;
  const answers = await Promise.all([ask("/api/add", nosferatu), phone.ask("/api/add", nosferatu)]);
  assert.deepEqual(answers.map((one) => one.number).sort(), [200, 400]);
  assert.equal(answers.find((one) => one.number === 400).answer.error, "This movie has already been added");
  assert.equal(world.list.length, 1);
});

test("two seasons of one show at the same moment: you get both", async (t) => {
  const { ask, world } = await startAll(t);
  const phone = await addPhone(ask);
  const beyond = { kind: "show", number: 76479 };
  await ask("/api/add", { ...beyond, seasons: [1] });
  const answers = await Promise.all([ask("/api/add", { ...beyond, seasons: [2] }), phone.ask("/api/add", { ...beyond, seasons: [3] })]);
  assert.deepEqual(answers.map((one) => one.number), [200, 200]);
  assert.deepEqual(world.list[0].seasons, [1, 2, 3]);
});

test("Sonarr is slow with your show: the movie from the phone doesn't have to wait for that", async (t) => {
  const { ask, world } = await startAll(t);
  const phone = await addPhone(ask);
  world.isSlow = true;
  const done = [];
  await Promise.all([
    ask("/api/add", { kind: "show", number: 76479, seasons: [1] }).then(() => done.push("show")),
    phone.ask("/api/add", { kind: "movie", number: 653 }).then(() => done.push("movie")),
  ]);
  assert.deepEqual(done, ["movie", "show"]);
});

test("a phone can't do anything else", async (t) => {
  const { ask } = await startAll(t);
  const phone = await addPhone(ask);
  for (const path of ["/api/phones", "/api/newer", "/api/update", "/api/keys", "/api/fresh", "/api/vpn", "/setup.html", "/checkup.html", "/fresh.html", "/vpn.html", "/phones.js", "/server.js"]) {
    assert.equal((await phone.ask(path)).number, 404, path);
  }
  for (const what of ["phones/add", "phones/remove", "phones/answer", "find", "connect", "checkup", "fix", "look", "remove", "notice", "update", "fresh", "vpn"]) {
    assert.equal((await phone.ask(`/api/${what}`, {})).number, 404, what);
  }
});

test("No means no", async (t) => {
  const { ask } = await startAll(t);
  const phone = await addPhone(ask, false);
  const { number, answer } = await phone.ask("/api/pair");
  assert.equal(number, 401);
  assert.match(answer.error, /Nobody clicked Yes on your PC/);
  assert.equal((await phone.ask("/api/status")).number, 401);
});

test("a code works once", async (t) => {
  const { ask } = await startAll(t);
  const first = await addPhone(ask);
  const thief = makePhone(`${first.origin}/pair.html#code=${first.code}`);
  assert.equal((await thief.pair()).number, 403);
  assert.equal((await thief.ask("/api/pair")).number, 401);
});

test("a new code kills the old one", async (t) => {
  const { ask } = await startAll(t);
  const old = makePhone((await ask("/api/phones/add", {})).answer[0].link);
  const newer = makePhone((await ask("/api/phones/add", {})).answer[0].link);
  assert.equal((await old.pair()).number, 403);
  assert.equal((await newer.pair()).number, 200);
});

test("a new code while a phone waits for your Yes: that Yes isn't for the phone from before", async (t) => {
  const { ask } = await startAll(t);
  const stranger = makePhone((await ask("/api/phones/add", {})).answer[0].link);
  await stranger.pair();
  await ask("/api/phones/add", {});
  assert.match((await ask("/api/phones/answer", { yes: true, name: "Mine" })).answer.error, /That phone isn't waiting anymore/);
  assert.equal((await stranger.ask("/api/status")).number, 401);
});

test("somebody who sends rubbish gets nothing, and can't use up your code", async (t) => {
  const { ask } = await startAll(t);
  const phone = makePhone((await ask("/api/phones/add", {})).answer[0].link);
  for (const rubbish of ["made-up", "", null, 5]) assert.equal((await phone.pair(rubbish)).number, 403);
  const half = { method: "POST", headers: { "Content-Type": "application/json" }, body: '{ "code": ' };
  assert.equal((await fetch(`${phone.origin}/api/pair`, half)).status, 400);
  assert.equal((await phone.ask("/api/pair", null)).number, 401);
  assert.equal((await phone.ask("//")).number, 400);
  assert.equal((await phone.pair()).number, 200);
});

test("nobody came? Then the code dies and the door shuts", async (t) => {
  const { ask } = await startAll(t, { phoneDoor: { patience: 300, goodbye: 50 } });
  const phone = makePhone((await ask("/api/phones/add", {})).answer[0].link);
  assert.equal((await fetch(phone.origin)).status, 200);
  const { port, host } = new URL(phone.origin);
  const line = net.connect(port, "127.0.0.1"); // somebody who's still talking when the door shuts
  t.after(() => line.destroy());
  line.on("error", () => {}).write(`POST /api/pair HTTP/1.1\r\nHost: ${host}\r\nContent-Type: application/json\r\nContent-Length: 9\r\n\r\n{`);
  await wait(500);
  await isShut(phone.origin);
  assert.ok(line.closed, "it hangs up on them too");
  assert.equal((await ask("/api/phones")).answer.code, false);
});

test("nobody clicked Yes: your first phone hears that, and only then the door shuts", async (t) => {
  const { ask } = await startAll(t, { phoneDoor: { patience: 300, goodbye: 1000 } });
  const phone = makePhone((await ask("/api/phones/add", {})).answer[0].link);
  await phone.pair();
  assert.deepEqual((await phone.ask("/api/pair")).answer, { allowed: false });
  await wait(500);
  const { number, answer } = await phone.ask("/api/pair");
  assert.equal(number, 401);
  assert.match(answer.error, /^Nobody clicked Yes on your PC/);
  await wait(1000);
  await isShut(phone.origin);
});

test("a new code right after the old one died: the door stays open for it", async (t) => {
  const { ask } = await startAll(t, { phoneDoor: { patience: 300, goodbye: 200 } });
  await ask("/api/phones/add", {});
  await wait(350);
  const phone = makePhone((await ask("/api/phones/add", {})).answer[0].link);
  await wait(250);
  assert.equal((await phone.pair()).number, 200);
});

test("an old code is worth nothing while the door is open for another phone", async (t) => {
  const { ask } = await startAll(t, { phoneDoor: { patience: 300 } });
  await addPhone(ask);
  const late = makePhone((await ask("/api/phones/add", {})).answer[0].link);
  await wait(500);
  assert.equal((await late.pair()).number, 403);
});

test("other websites, forms and made-up names can't pair", async (t) => {
  const { ask } = await startAll(t);
  const phone = makePhone((await ask("/api/phones/add", {})).answer[0].link);
  assert.equal((await phone.pair(phone.code, { Origin: "https://movies.example" })).number, 403);
  assert.equal((await phone.pair(phone.code, { "Content-Type": "text/plain" })).number, 403);
  const question = http.get(phone.origin, { headers: { Host: "movies.example" } });
  const [reply] = await once(question, "response");
  reply.resume();
  assert.equal(reply.statusCode, 403);
  assert.equal((await phone.pair()).number, 200, "none of that used up the code");
});

test("nobody can fill up your memory", async (t) => {
  const { ask } = await startAll(t);
  const phone = makePhone((await ask("/api/phones/add", {})).answer[0].link);
  assert.equal((await phone.pair("x".repeat(20_000))).number, 413);
});

test("a thousand questions in one go, and nobody reads the answers: that can't fill it up either", async (t) => {
  const { ask } = await startAll(t);
  const { host, hostname, port } = new URL((await ask("/api/phones/add", {})).answer[0].link);
  const line = net.connect(port, hostname);
  t.after(() => line.destroy());
  let said = "";
  line.setEncoding("utf8").on("data", (piece) => (said += piece));
  line.write(`GET /ask.js HTTP/1.1\r\nHost: ${host}\r\n\r\n`.repeat(1000));
  await Promise.race([once(line, "close"), wait(1500)]);
  const files = said.split("HTTP/1.1 200 OK").length - 1;
  assert.ok(files > 0 && files <= 100, `it handed out ${files}`);

  // A hundred lines then? It gets fifty.
  line.destroy();
  await wait(100);
  const lines = Array.from({ length: 100 }, () => net.connect(port, "127.0.0.1").on("error", () => {}));
  t.after(() => lines.forEach((one) => one.destroy()));
  await wait(500);
  assert.equal(lines.filter((one) => !one.closed).length, 50);
});

test("Remove locks a phone out right away, and the last one shuts the door", async (t) => {
  const { ask, folder } = await startAll(t, { fresh: true });
  const couch = await addPhone(ask, true, "Couch");
  const kitchen = await addPhone(ask, true, "Kitchen");
  const remove = async (name) => {
    const { list } = (await ask("/api/phones")).answer;
    await ask("/api/phones/remove", { id: list.find((one) => one.name === name).id });
  };
  await remove("Couch");
  const { number, answer } = await couch.ask("/api/status");
  assert.equal(number, 401);
  assert.match(answer.error, /isn't paired anymore/);
  const written = JSON.parse(await readFile(path.join(folder, "phones.json"), "utf8"));
  assert.deepEqual(written.list.map((one) => one.name), ["Kitchen"], "or it's back after a restart");
  assert.equal((await kitchen.ask("/api/status")).number, 200);
  await remove("Kitchen");
  await isShut(kitchen.origin);
});

test("Remove also hangs up on a phone that's in the middle of a question", async (t) => {
  const { ask, world } = await startAll(t);
  const phone = await addPhone(ask);
  await addPhone(ask); // another one, that stays. So the door stays open
  world.moods.radarr = "slow";
  const question = phone.ask("/api/search?q=phantom");
  await wait(200);
  await ask("/api/phones/remove", { id: (await ask("/api/phones")).answer.list[0].id });
  await assert.rejects(question, "it shouldn't get its answer anymore");
});

test("you remove your old phone while the new one is on its way: the door stays open for it", async (t) => {
  const { ask } = await startAll(t);
  await addPhone(ask);
  const newer = makePhone((await ask("/api/phones/add", {})).answer[0].link);
  await ask("/api/phones/remove", { id: (await ask("/api/phones")).answer.list[0].id });
  assert.equal((await newer.pair()).number, 200);
});

test("your phones are still there after a restart, and the file doesn't have their passes", async (t) => {
  const before = await startAll(t, { fresh: true });
  const phone = await addPhone(before.ask);
  const written = await readFile(path.join(before.folder, "phones.json"), "utf8");
  assert.match(written, /Living room phone/);
  assert.ok(!written.includes(phone.cookies().split("remote=")[1]));

  const after = await startAll(t, { phones: JSON.parse(written) });
  const { answer: codes } = await after.ask("/api/phones/add", {}); // only to find out which door it has now
  const samePhone = makePhone(codes[0].link, phone.cookies());
  assert.equal((await samePhone.ask("/api/status")).number, 200);
});

test("a pass lasts half a year, and then the phone goes off the list too", async (t) => {
  const { ask } = await startAll(t, { phoneDoor: { patience: 300 } });
  const phone = await addPhone(ask);
  assert.equal((await phone.ask("/api/status")).number, 200);
  await wait(500); // the code is gone by now
  assert.equal((await ask("/api/phones")).answer.list.length, 1);
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 181 * 24 * 60 * 60 * 1000 });
  assert.equal((await phone.ask("/api/status")).number, 401);
  assert.deepEqual((await ask("/api/phones")).answer.list, []);
  await isShut(phone.origin); // it was the last one
});

test("every phone on the list is too old: it hears that it has to pair again, and it doesn't get in", async (t) => {
  const { ask, world } = await startAll(t);
  const phone = await addPhone(ask);
  assert.equal((await phone.ask("/api/status")).number, 200);
  const [{ id: print }] = (await ask("/api/phones")).answer.list;
  const old = { name: "Couch", since: new Date(Date.now() - 181 * 24 * 60 * 60 * 1000).toISOString(), print };
  await ask("/api/phones/remove", { id: print });
  await isShut(phone.origin);

  const { port } = new URL(phone.origin); // that door is free now
  const after = await startAll(t, { phones: { list: [old] }, phoneDoor: { port: Number(port) } }); // half a year later
  const late = makePhone(`${phone.origin}/#code=x`, phone.cookies());
  for (const [path, send] of [["/api/status"], ["/api/search?q=phantom"], ["/api/library"], ["/api/add", { kind: "movie", number: 653 }]]) {
    const { number, answer } = await late.ask(path, send);
    assert.equal(number, 401, path);
    assert.match(answer.error, /^This phone isn't paired anymore\. On your PC, click Phones/);
  }
  assert.equal((await late.ask("/api/pair")).number, 401);
  assert.deepEqual([world.list.length, after.world.list.length], [0, 0]);
});

test("two phones with the same name get a number, so you know which one you remove", async (t) => {
  const { ask } = await startAll(t);
  for (const name of ["", "Kitchen", " ", "Kitchen", "Phone"]) await addPhone(ask, true, name);
  assert.deepEqual((await ask("/api/phones")).answer.list.map((one) => one.name), ["Phone", "Kitchen", "Phone 2", "Kitchen 2", "Phone 3"]);
});

test("away from home, with Tailscale", async (t) => {
  const { ask, folder } = await startAll(t, { fresh: true });
  assert.equal((await ask("/api/phones/away", { address: "http://movies.example" })).number, 502);
  await ask("/api/phones/away", { address: "https://MediaBox.tail1234.ts.net/" });
  assert.equal(JSON.parse(await readFile(path.join(folder, "phones.json"), "utf8")).away, "mediabox.tail1234.ts.net");
  const { answer: codes } = await ask("/api/phones/add", {});
  assert.equal(codes[1].name, "Tailscale");
  assert.match(codes[1].link, /^https:\/\/mediabox\.tail1234\.ts\.net\/pair\.html#code=/);

  // Tailscale passes questions on to the same door, and keeps the name the phone used.
  const { hostname, port } = new URL(codes[0].link);
  const headers = { Host: "mediabox.tail1234.ts.net", Origin: "https://mediabox.tail1234.ts.net", "Content-Type": "application/json" };
  const question = http.request({ hostname, port, path: "/api/pair", method: "POST", headers });
  question.end(JSON.stringify({ code: codes[1].link.split("#code=")[1] }));
  const [reply] = await once(question, "response");
  reply.resume();
  assert.equal(reply.statusCode, 200);
});

test("only the address of your Wi-Fi or your cable goes in the code", (t) => {
  const at = (address, more) => ({ family: "IPv4", internal: false, netmask: "255.255.255.0", address, ...more });
  t.mock.method(os, "networkInterfaces", () => ({
    "Wi-Fi": [at("fe80::1", { family: "IPv6" }), at("192.168.1.50")],
    Ethernet: [at("169.254.10.20")], // no cable in it
    "Loopback Pseudo-Interface 1": [at("127.0.0.1", { internal: true })],
    "vEthernet (WSL)": [at("172.20.0.1")],
    "vEthernet (Default Switch)": [at("172.28.0.1")],
    "vEthernet (nat)": [at("172.31.16.1")],
    "vEthernet (New Virtual Switch)": [at("192.168.1.51")], // a virtual PC shares your cable, and your address moved here
    "VirtualBox Host-Only Network": [at("192.168.56.1")],
    "VMware Network Adapter VMnet8": [at("192.168.147.1")],
    ProtonVPN: [at("10.2.0.2")],
    Mullvad: [at("10.64.0.2", { netmask: "255.255.255.255" })], // room for one, so no phone in there
    "Local Area Connection* 10": [at("192.168.137.1")],
  }));
  assert.deepEqual(homeAddresses(), [
    { name: "Wi-Fi", address: "192.168.1.50" },
    { name: "vEthernet (New Virtual Switch)", address: "192.168.1.51" },
  ]);
});

test("no network, or another program behind the same door", async (t) => {
  const taken = http.createServer().listen(0, "0.0.0.0"); // like ours. On Windows, a program on IPv6 isn't in the way
  await once(taken, "listening");
  t.after(() => taken.close());
  const said = t.mock.method(console, "error", () => {});
  const phones = { list: [{ name: "Couch", since: new Date().toISOString(), print: "none" }] };
  const { ask, world } = await startAll(t, { phones, phoneDoor: { port: taken.address().port } });
  assert.match((await ask("/api/phones/add", {})).answer.error, /port \d+ is in use/);
  world.homes = [];
  assert.match((await ask("/api/phones/add", {})).answer.error, /isn't connected to a network/);
  if (saysWhy) assert.match((await ask("/api/phones/open", {})).answer.error, /isn't connected to a network/);
  assert.match(said.mock.calls[0]?.arguments[0], /port \d+ is in use/, "with a phone on the list, it tried by itself at the start");
});

test("the other program lets go of the door: opening the Phones page is enough", async (t) => {
  const taken = http.createServer().listen(0, "0.0.0.0"); // like ours. On Windows, a program on IPv6 isn't in the way
  await once(taken, "listening");
  t.after(() => taken.close());
  const { port } = taken.address();
  t.mock.method(console, "error", () => {});
  const phones = { list: [{ name: "Couch", since: new Date().toISOString(), print: "none" }] };
  const { ask } = await startAll(t, { phones, phoneDoor: { port } });
  assert.match((await ask("/api/phones")).answer.error, /port \d+ is in use/);
  taken.close();
  await once(taken, "close");
  assert.equal((await ask("/api/phones")).answer.list.length, 1);
  assert.equal((await fetch(`http://127.0.0.1:${port}/`)).status, 200);
});
