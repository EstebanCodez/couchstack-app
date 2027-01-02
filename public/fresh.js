// "Set it all up", for a PC without the five apps. You fill in a form, and then you see how far it is.
import { ask, say } from "./ask.js";
import "./newer.js";
import { makeRex } from "./rex.js";

const title = document.querySelector("#title");
const message = document.querySelector("#message");
const form = document.querySelector("#fresh");
const drives = document.querySelector("#drives");
const yours = document.querySelector("#yours"); // your VPN
const noVpn = yours.querySelector("p").textContent; // what it says when there's none on this PC
const bar = document.querySelector("#bar");
const rex = makeRex(bar.querySelector(".floor")); // he stands at the end of the bar, and dances while it comes his way
const list = document.querySelector("#steps");
const then = document.querySelector("#then");
const left = document.querySelector("#left"); // what only you can do
const apps = document.querySelector("#five"); // one line that says the apps are there
const sites = left.querySelector("[data-card=sites]");
const awake = left.querySelector("[data-card=awake]");
const old = document.querySelector("#old");
const signIn = document.querySelector("#signin"); // did you create a name and password here? Then Prowlarr asks for it
const retry = document.querySelector("#retry");
const ready = document.querySelector("#ready");
const halfway = document.querySelector("#halfway");
const back = document.querySelector("#back"); // out of the form, when one of those two got you there
const go = document.querySelector("#go"); // the first time only: on to the whole app
const start = document.querySelector("#start");
const check = document.querySelector("#check");
const mine = document.querySelector("#mine"); // and for who doesn't need the big button
const five = [...form.querySelectorAll("li a")].map((link) => link.textContent);
for (const card of left.querySelectorAll("[data-card]")) {
  const [name, words, link] = card.querySelectorAll("h3, p, a");
  card.first = [name.textContent, [...words.childNodes], link?.getAttribute("href"), link?.textContent]; // what the page says at first
}
const isNew = document.querySelector("nav").matches(".first"); // your first time? Then your own steps count too
const protonComes = "Installing Proton VPN";
const almost = ["Almost ready", "Proton VPN is still installing. After that, sign in and connect, and you're done."];
let said = []; // the title and the line below it, for when these two aren't true anymore
let noLuck = ""; // why this PC still falls asleep, after you clicked the button
let early = isNew ? askCards() : null; // the page opens with two questions, and with a lot going on each one takes seconds. So ask both at once

// Asks how far it is, and again every second while it's busy. With what you filled in, it starts first.
async function look(answers) {
  const now = await ask("/api/fresh", answers);
  const isYourTurn = !now.busy && describe(now).includes(left);
  if (isYourTurn && !list.hidden && !bar.hidden) await finish(now);
  else draw(now, isYourTurn ? await inTime(early ?? askCards()) : []);
  early = null;
  if (now.busy) setTimeout(look, 1000);
}

// The check-up knows which of your own steps are done. No answer? Then the cards stay as they are.
function askCards() {
  return ask("/api/checkup", {}).catch(() => []);
}

// The page waits for it, so the first thing you see is right. But one slow app can hold it up. So after four seconds the page
// comes first, and the checkmarks follow.
async function inTime(asked) {
  const cards = await Promise.race([asked, new Promise((done) => setTimeout(done, 4000))]);
  if (!cards) asked.then(() => lookAgain(asked));
  return cards ?? [];
}

// The steps of your PC are done, and yours are next. The browser takes a picture of before and after, and moves everything
// from the one to the other. So you see that it's still the same list.
async function finish(now) {
  drawSteps(now.steps);
  change(title, sayStep(now.steps.at(-1).name, "done"));
  fillBar(now.steps.length);
  rex.cheer();
  const [cards] = await Promise.all([inTime(askCards()), new Promise((done) => setTimeout(done, 900))]);
  document.startViewTransition(() => draw(now, cards)).ready.catch(() => {}); // nobody sees the window? Then nothing moves
}

// New words come up softly. The same words again? Then nothing happens, so this can run every second.
function change(element, words) {
  element.hidden = !words;
  if (element.textContent === words) return;
  element.textContent = words;
  element.animate({ opacity: [0, 1] }, 400);
}

function draw(now, cards) {
  const [headline, words, ...parts] = describe(now);
  said = [headline, words];
  title.classList.remove("busy"); // it knows what's there
  change(title, headline); // only when it's new, so it's read out loud once
  change(message, words);
  if (!now.busy) fillVpn(now.vpn, now.isComing); // before you see it
  show(...parts);
  go.hidden = !(now.first === "rest" && parts.includes(left));
  if (now.first === "apps") drawMine(now, parts);
  else mine.hidden = true;
  retry.textContent = now.first !== "rest" ? "Try again" : now.halfway ? "Finish setup" : "Install what's missing";
  retry.classList.toggle("quiet", now.first === "rest");
  if (now.prowlarr) sites.first[2] = now.prowlarr; // yours can be at another door
  if (now.busy) sessionStorage.sleeps = now.sleeps ? "yes" : ""; // so the page still knows it when you load it again
  awake.hidden = !sessionStorage.sleeps; // it never sleeps? Then there's nothing to say about it
  if (now.busy) drawBar(now.steps);
  drawSteps(now.steps);
  if (!form.drive) fillDrives(now.drives, now.lastDrive); // while it's busy there are none, so then it waits
  sessionStorage.halfway = now.halfway || now.steps.some((step) => step.state !== "done") ? "yes" : ""; // a note for Apps
  sessionStorage.left = parts.includes(left) && !now.busy ? "yes" : ""; // and one for Apps and VPN, so you can get back here
  title.classList.toggle("done", parts.includes(left) && !isNew);
  left.classList.toggle("soon", now.busy);
  apps.hidden = !isNew || now.busy;
  const isWhole = now.steps.length > 0 && now.steps.every((step) => step.state === "done") && !now.missing.length;
  change(apps.querySelector("h3"), isWhole ? "All five apps installed and connected" : "Apps connected");
  if (now.busy) clearLeft();
  else if (parts.includes(left)) checkLeft(cards);
}

// You had a few of them already, and now setup does the rest. So what the check-up said about them isn't true anymore.
function clearLeft() {
  check.classList.add("later");
  left.classList.remove("still");
  for (const card of left.querySelectorAll("[data-card]:not(.done, .coming)")) {
    card.classList.remove("extra");
    change(card.querySelector("h3"), card.first[0]);
  }
}

// The first time there's no menu. So whoever has the apps already, or gets sent to another page, goes there from here.
function drawMine({ busy, steps }, parts) {
  const [toApps, toSetup] = mine.querySelectorAll("a");
  const isTried = steps.length > 0;
  mine.hidden = busy;
  mine.querySelector("p").hidden = isTried || !parts.includes(form);
  toApps.textContent = isTried ? "Open Apps" : parts.includes(ready) ? "Connect them" : "Connect them yourself";
  toApps.classList.toggle("quiet", !parts.includes(ready));
  toSetup.hidden = !steps.some(({ words }) => words?.includes("Open Setup"));
}

// It doesn't count yet? Then Windows can be waiting for your Yes. After that you only have to wait.
const meanwhile = ([first]) =>
  !["busy", "waiting"].includes(first.state) || /^\d/.test(first.words)
    ? "This takes a few minutes. Leave Couchstack open. You can keep using your PC."
    : "Windows asks for your permission once. Click Yes. If you don't see the question, click the flashing shield in the taskbar.";

// First it says "Install the apps", then "Installing the apps", and then "Apps installed".
const tenses = { Install: ["Installing", "installed"], Create: ["Creating", "created"], "Set up": ["Setting up", "set up"], Connect: ["Connecting", "connected"] };
function sayStep(name, state) {
  const [, verb, what] = name.match(/^(Set up|\w+) (.+)/);
  const [busy, done] = tenses[verb];
  if (state === "busy") return `${busy} ${what}`;
  if (state === "done") return `${what.replace(/^the (.)/, (_, letter) => letter.toUpperCase())} ${done}`;
  return name;
}

// Where it is now. Between two steps nothing is busy, so then it's the first one that waits. Right after you press the
// button there are none at all, and then it says -1.
function findNow(steps) {
  const at = steps.findIndex((step) => step.state === "busy");
  return at < 0 ? steps.findIndex((step) => step.state === "waiting") : at;
}

const inWords = (names) => new Intl.ListFormat("en").format(names); // Radarr, Sonarr, and Jellyfin
const onlyClosed = (known = []) =>
  known.length && `Can't reach ${inWords(known)} anymore. If ${known.length === 1 ? "it's" : "they're"} uninstalled, continue. If not, open ${known.length === 1 ? "it" : "them"} first, or you'll get a second one.`;

// The line at the top, what it says below that, and which parts of the page you see.
function describe({ can, missing, known, busy, steps, first, halfway }) {
  const done = steps.filter((step) => step.state === "done").length;
  if (busy && findNow(steps) < 0) return ["Getting ready", ""];
  if (busy) return [sayStep(steps[findNow(steps)].name, "busy"), meanwhile(steps), bar, list, ...(isNew ? [then, left] : [])];
  if (first === "rest") {
    const isWhole = steps.length > 0 && steps.length === done && !missing.length;
    const more = halfway || (can && missing.length) ? [retry] : []; // you can still let it do the others
    const words = "Finish these, and Couchstack is ready.";
    if (!isWhole) return ["The last steps", words, left, ...(steps.length ? [old] : []), ...more];
    return ["Now it's your turn", words, bar, left, old, signIn];
  }
  if (steps.length > done) return ["Setup isn't finished yet", "Fix the first problem, then click Try again. What's done stays done.", list, retry];
  if ((steps.length || sessionStorage.left) && !missing.length) return ["All five apps are installed and connected", "These last things are up to you. Prowlarr and Jellyfin ask for the name and password you created.", left, old];
  if (halfway) return ["Setup isn't finished yet", "It stopped halfway. Click Try again, and it goes on from there.", retry];
  if (!can && first === "apps") return ["Welcome to Couchstack", "Couchstack can only install the apps for you on Windows."];
  if (!can) return ["This only works on Windows", ""];
  if (!missing.length && first === "apps") return ["Welcome to Couchstack", "All five apps are on this PC already, so you only have to connect them.", ready];
  if (!missing.length) return ["You have all five already", "Apps shows what each one needs. If setup stopped halfway last time, click Finish setup.", ready];
  const here = five.filter((name) => !missing.includes(name));
  const words = [
    here.length && `You have ${inWords(here)} already, so this only installs the others. Existing passwords stay the same.`,
    onlyClosed(known),
  ];
  return [first === "apps" ? "Welcome to Couchstack" : "Set it all up", words.filter(Boolean).join(" "), form];
}

function show(...parts) {
  for (const part of [form, bar, list, then, left, old, signIn, retry, ready]) part.hidden = !parts.includes(part);
}

// How far it is. The first step says "3 of 5 installed", so the bar moves during that one too. It always goes on to just
// before the next stop, and style.css makes it slow down on the way. So it never stands still, and never gets there too early.
function drawBar(steps) {
  const at = findNow(steps);
  const [, here, all] = steps[at]?.words?.match(/^(\d+) of (\d+)/) ?? [0, 0, at ? 1 : 5]; // it only counts after your Yes
  bar.classList.remove("sure");
  bar.querySelector("progress").max = steps.length + countYours() || 1;
  bar.querySelector("progress").value = at + (Number(here) + 0.9) / all;
  change(bar.querySelector("p"), `Step ${at + 1} of ${steps.length + countYours()}`);
  rex.feel("busy", at / bar.querySelector("progress").max);
}

// Your own steps are on the bar too. So it isn't full until you're done as well.
const countYours = (more = "") => (isNew ? left.querySelectorAll(`li:not(#five, .later, .extra, [hidden])${more}`).length : 0);

// No guessing here: this many of your PC's steps are done, and this many of yours.
function fillBar(steps) {
  const done = steps + countYours(".done");
  const all = steps + countYours();
  bar.classList.add("sure");
  bar.querySelector("progress").max = all || 1;
  bar.querySelector("progress").value = done;
  const end = isNew ? "" : " "; // without a list of your own the bar is about to go, so it keeps its size until then
  change(bar.querySelector("p"), done < all ? `Step ${done + 1} of ${all}` : end);
  rex.feel("asleep", done / (all || 1)); // your PC is done, and he lets you do your part
}

// This runs every second. So the lines stay, and only what changed gets written. With new lines, everything that moves
// would start over each time.
function drawSteps(steps) {
  while (list.children.length > steps.length) list.lastChild.remove();
  for (const [i, { name, state, words = "" }] of steps.entries()) {
    const line = list.children[i] ?? list.appendChild(document.createElement("li"));
    if (!line.children.length) line.append(document.createElement("span"), document.createElement("small"));
    line.className = { done: "on", problem: "off" }[state] ?? state;
    change(line.children[0], sayStep(name, state));
    change(line.children[1], words);
  }
}

// Did you do one more in the meantime? Then it gets its checkmark.
async function lookAgain(asked) {
  if (left.hidden || left.matches(".soon")) return; // soon: it isn't your turn yet
  const cards = await (asked ?? askCards());
  if (cards.length && !left.hidden) checkLeft(cards, true); // you can click on to something else while it looks
}

// What's left for you, and what the check-up says about it. isOpen: you're looking at it already.
function checkLeft(cards, isOpen) {
  for (const { id, status, why, wrong, button, tip, address, todo, proton } of cards) {
    const card = left.querySelector(`[data-card="${id}"]`);
    if (!card) continue;
    const [plan, ...rest] = card.first;
    const isDone = status === "ok";
    const isLost = Boolean(why?.includes("If you use it")); // it needs qBittorrent, and that isn't connected
    const noIdea = status === "unknown" && !isLost && `Can't check your ${id === "vpn" ? "VPN" : "search sites"}`; // an app is closed
    if (card === awake) {
      if (status !== "problem" && !isDone) continue;
      if (!isDone) sessionStorage.sleeps = "yes"; // so it stays on the list after you did it
      card.hidden = !sessionStorage.sleeps;
    }
    change(card.querySelector("h3"), isDone ? card.dataset.done : proton === "coming" ? protonComes : isLost ? "Connect qBittorrent" : noIdea || (todo ?? plan)); // todo: one site is in, and it isn't enough yet
    card.classList.toggle("done", isDone);
    card.classList.toggle("extra", isLost);
    card.classList.toggle("coming", proton === "coming");
    card.classList.toggle("here", proton === "here");
    if (card === awake) say(card.querySelector("p"), isDone ? "" : noLuck || `${wrong} ${why}`);
    else if (proton === "failed") send(card, "Proton VPN didn't install. The VPN page has a link to get it.", "vpn.html", "Open VPN");
    else if (proton) fillProton(card, proton === "coming");
    else if (isLost) send(card, "Without it, Couchstack can't show your download progress or check your VPN.", "setup.html", "Open Apps");
    else if (button) send(card, wrong, "checkup.html", "Open Setup"); // Setup has a button that fixes this
    else if (tip) send(card, tip, address, "Open Prowlarr");
    else if (todo) send(card, `${wrong} ${why}`, "vpn.html", "Open VPN"); // it's on, and that server isn't for downloads
    else if (noIdea) send(card, why, "setup.html", "Open Apps");
    else send(card, ...rest);
  }
  if (!left.querySelector("[data-card]:not(.done, [data-card=awake])")) sessionStorage.left = ""; // both done? Then no page has to send you back here
  const isFirst = !go.hidden;
  const wrong = [...new Set(cards.filter(({ id, status, later }) => status === "problem" && !later && !["vpn", "sites", "awake"].includes(id)).map((one) => one.wrong))];
  if (isFirst) {
    // The first time, there can be a card for an app you don't use. And the last card is only there when something else is wrong.
    for (const card of left.querySelectorAll("[data-card]:not([data-card=awake])")) card.hidden = cards.length > 0 && !cards.some(({ id }) => id === card.dataset.card);
    check.classList.toggle("later", !wrong.length);
    change(check.querySelector("h3"), wrong.length > 1 ? `Fix ${wrong.length} more things` : "Fix one more thing");
    change(check.querySelector("p"), wrong.join(" "));
  }
  // The bright button is what you do next. Is there nothing left to do? Then that's the big one at the bottom.
  const open = [...left.querySelectorAll("li:not(.done, .extra, [hidden])")].filter((card) => !isFirst || !card.matches(".later"));
  const next = open.find((card) => !card.matches(".coming"));
  for (const button of left.querySelectorAll("a, button")) button.classList.toggle("quiet", button.parentElement !== next);
  const isReady = cards.length > 0 && !wrong.length && open.every((card) => card.matches(".later")); // later: only if you want to
  const isWaiting = isFirst && open.length > 0 && !next; // you did all you can, and Proton VPN is still on its way
  const [headline, words] = isReady ? ["Couchstack is ready", ""] : isWaiting ? almost : said;
  const drawTop = () => {
    change(title, headline);
    change(message, words);
    if (!isFirst) return;
    fillBar(list.children.length);
    if (isReady && !title.matches(".done")) rex.cheer();
    title.classList.toggle("done", isReady); // the only checkmark up there, so it's the end when you see it
    start.textContent = isReady ? "Start using Couchstack" : "Skip this for now";
    start.classList.toggle("quiet", !isReady);
  };
  // At the end the line below the title goes, and all the rest moves up. So that slides too, like in finish().
  if (isOpen && isFirst && isReady && !title.matches(".done")) {
    left.classList.add("still");
    document.startViewTransition(drawTop).ready.catch(() => {});
  } else drawTop();
}

// This one is a press, so you don't have to go to another page for it.
awake.querySelector("button").addEventListener("click", async ({ target }) => {
  target.disabled = true;
  title.focus({ preventScroll: true }); // the button is about to go
  noLuck = "";
  try {
    const { status } = await ask("/api/fix", { id: "awake" });
    if (status !== "ok") throw new Error("This isn't fixed yet. Wait a minute, then click it again.");
  } catch (problem) {
    say(awake.querySelector("p"), (noLuck = problem.message));
  }
  await lookAgain();
  target.disabled = false;
  if (noLuck) target.focus({ preventScroll: true }); // it's still there. And whoever can't see the page hears what's wrong with it
});

// Proton VPN can take longer than the five. Until it's there, its card has a ring that turns, and no button.
function fillProton(card, isComing) {
  card.classList.toggle("coming", isComing);
  change(card.querySelector("h3"), isComing ? protonComes : card.first[0]);
  send(card, isComing ? "This can take a few minutes. Couchstack tells you when it's done." : "Proton VPN is installed. Sign in to it and connect.", "vpn.html", "Open VPN");
}

function send(card, words, href, textContent) {
  card.querySelector("p").replaceChildren(...[words].flat());
  Object.assign(card.querySelector("a"), { href, textContent, target: href.endsWith(".html") ? "" : "_blank" }); // our own pages stay in this window
}

// There's a VPN on this PC already. Is it Proton? Then there's nothing to get. Is it another one? Two can get in each other's
// way, so then you have to ask for Proton yourself. Did Proton not make it after all? Then it's like there never was one.
function fillVpn(vpn, isComing) {
  const name = vpn ?? "";
  const box = form.proton;
  const words = yours.querySelector("p");
  const isProton = name === "Proton VPN";
  box.parentElement.hidden = isProton;
  if (isProton) {
    box.checked = false;
    words.textContent = isComing ? "Proton VPN is still installing." : "Proton VPN is on this PC already. You need a paid plan, because the free one doesn't allow these downloads.";
  } else if (name !== (yours.dataset.name ?? "")) {
    box.checked = !name;
    words.textContent = name ? `${name} is on this PC already, so you can use that one. Proton VPN is recommended, and needs a paid plan.` : noVpn;
  }
  yours.dataset.name = name; // the page asks more than once, and what you clicked has to stay
  yours.dataset.coming = isComing ? "yes" : "";
}

// It can be there by now, or it didn't install. No answer? Then the form stays as it is.
async function askVpn() {
  const now = await ask("/api/fresh").catch(() => ({}));
  if (now.can && !now.busy) fillVpn(now.vpn, now.isComing);
  return now;
}

// A line for each drive, and the one with the most room is picked. Did you pick one the last time? Then it's that one again,
// so everything stays together. Is there only one? Then there's nothing to ask.
function fillDrives(all, last) {
  const inGB = (bytes) => Math.floor(bytes / 1024 ** 3);
  const keeps = (bytes) => (inGB(bytes) < 50 ? "Couchstack keeps 20 GB free." : ""); // on a big drive you never notice
  if (all.length === 1) drives.querySelector("h3").textContent = `Your movies and shows go to ${all[0].name}\\data. That drive has ${inGB(all[0].free)} GB left. ${keeps(all[0].free)}`.trim();
  const isThere = all.some(({ name }) => name === last); // you can unplug a drive
  for (const { name, free } of all) {
    const label = document.createElement("label");
    const dot = document.createElement("input");
    dot.type = "radio";
    dot.name = "drive";
    dot.value = name;
    dot.checked = isThere ? name === last : all.every((other) => other.free <= free);
    label.className = "tick";
    label.hidden = all.length === 1;
    label.append(dot, [`${name}\\data, ${inGB(free)} GB free`, keeps(free)].filter(Boolean).join(". "));
    drives.append(label);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  const problemLine = form.querySelector(".problem");
  button.disabled = back.disabled = true; // right away, so pressing Enter twice starts it once
  button.textContent = "Loading...";
  say(problemLine, "");
  try {
    await look(Object.fromEntries(new FormData(form)));
    form.password.value = ""; // nobody keeps it, and that goes for this page too
    scrollTo(0, 0); // you pressed a button far down
    title.focus(); // and it's gone now. So the keyboard waits on the line that says how it goes
  } catch (problem) {
    say(problemLine, problem.message);
    problemLine.scrollIntoView({ block: "nearest" }); // it's below the button, so it can be outside your window
  }
  button.disabled = back.disabled = false;
  button.textContent = "Set it all up";
  if (document.activeElement === document.body) button.focus({ preventScroll: true }); // it lost your keyboard while it was off
});

for (const button of [retry, halfway]) {
  button.addEventListener("click", async () => {
    const words = button.textContent;
    const isNew = words === "Install what's missing"; // then nothing ran before, or it got to the end
    button.disabled = true;
    button.textContent = "Loading...";
    const { known, missing = [] } = await askVpn();
    button.disabled = false;
    button.textContent = words;
    title.textContent = isNew ? "Install what's missing" : "Finish setup";
    const isEmpty = missing.length === five.length; // you clicked No, for example. Then there's no name and password yet
    const again = isEmpty ? "Nothing is installed yet, so you can still change anything here." : "It goes on where it stopped. Use the same drive as last time.";
    const plan = isNew ? "Apps you have already keep their own passwords." : again;
    say(message, [plan, onlyClosed(known)].filter(Boolean).join(" "));
    if (!isNew && !isEmpty) {
      form.querySelector("#login h3").textContent = "Enter the name and password you created here last time.";
      for (const part of form.querySelectorAll(":scope > p:first-child, :scope > ul, #keep")) part.hidden = true; // you read that already
    }
    title.classList.remove("done");
    show(form);
    go.hidden = mine.hidden = true;
    back.hidden = false;
    form.querySelector("input:invalid").focus(); // on to the first box that's still empty
  });
}

// Nothing started yet, so the page opens again the way it was.
back.addEventListener("click", () => location.reload());

// From here on it's the whole app, with the menu.
start.addEventListener("click", async () => {
  await ask("/api/first", { step: "over" });
  if (old.hidden) sessionStorage.left = ""; // you connected them yourself, so there's no list to come back to
  location.href = "index.html";
});

// Something went wrong, and nothing up there caught it? Then say what. Was it busy? Then ask again, because a PC that
// falls asleep halfway loses one question. Did the very first question go wrong? Then there's nothing here yet, so ask that again too.
addEventListener("unhandledrejection", ({ reason }) => {
  title.classList.remove("busy", "done");
  if (title.textContent !== reason.message) title.textContent = reason.message;
  if (!list.children.length && said.length) return;
  say(message, "");
  show(); // nothing moves while it isn't running
  early = null; // that answer is old by then
  setTimeout(look, said.length ? 1000 : 3000);
});

// Prowlarr opens next to this page. So when you come back, look if there's one more to check off.
addEventListener("focus", () => lookAgain());
// A site needs a moment to get from Prowlarr to Radarr, and Proton VPN can still be installing.
setInterval(() => {
  if (document.hidden) return;
  lookAgain();
  if (!form.hidden && yours.dataset.coming) askVpn();
}, 10_000);
look();
