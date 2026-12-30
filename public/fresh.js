// "Set it all up", for a PC without the five apps. You fill in a form, and then you see how far it is.
import { ask, say } from "./ask.js";
import "./newer.js";

const title = document.querySelector("#title");
const message = document.querySelector("#message");
const form = document.querySelector("#fresh");
const drives = document.querySelector("#drives");
const yours = document.querySelector("#yours"); // your VPN
const bar = document.querySelector("#bar");
const list = document.querySelector("#steps");
const left = document.querySelector("#left");
const old = document.querySelector("#old");
const signIn = document.querySelector("#signin"); // did you create a name and password here? Then Prowlarr asks for it
const retry = document.querySelector("#retry");
const ready = document.querySelector("#ready");
const halfway = document.querySelector("#halfway");
const go = document.querySelector("#go"); // the first time only: on to the whole app
const start = document.querySelector("#start");
const check = document.querySelector("#check");
const mine = document.querySelector("#mine"); // and for who doesn't need the big button
const five = [...form.querySelectorAll("li a")].map((link) => link.textContent);
let said = []; // the title and the line below it, for when "Couchstack is ready" isn't true anymore

// Asks how far it is, and again every second while it's busy. With what you filled in, it starts first.
async function look(answers) {
  const now = await ask("/api/fresh", answers);
  if (!bar.hidden && !now.busy) await finish(now.steps);
  draw(now);
  if (now.busy) setTimeout(look, 1000);
}

// The last step is over. So the bar runs to the end first, and then you see what's left.
async function finish(steps) {
  if (steps.some((step) => step.state !== "done")) return;
  drawSteps(steps);
  bar.classList.add("full");
  bar.querySelector("progress").value = steps.length;
  change(bar.querySelector("p"), `Step ${steps.length} of ${steps.length}`);
  await new Promise((done) => setTimeout(done, 900));
  bar.classList.remove("full");
}

// New words come up softly. The same words again? Then nothing happens, so this can run every second.
function change(element, words) {
  element.hidden = !words;
  if (element.textContent === words) return;
  element.textContent = words;
  element.animate({ opacity: [0, 1] }, 400);
}

function draw(now) {
  const [headline, words, ...parts] = describe(now);
  said = [headline, words];
  title.classList.remove("busy"); // it knows what's there
  change(title, headline); // only when it's new, so it's read out loud once
  change(message, words);
  show(...parts);
  go.hidden = !(now.first === "rest" && parts.includes(left));
  if (now.first === "apps") drawMine(now, parts);
  else mine.hidden = true;
  retry.textContent = now.first !== "rest" ? "Try again" : now.halfway ? "Finish setup" : "Install what's missing";
  retry.classList.toggle("quiet", now.first === "rest");
  if (now.prowlarr) left.querySelector("[target]").href = now.prowlarr; // yours can be at another door
  drawBar(now.steps);
  drawSteps(now.steps);
  if (!form.drive) fillDrives(now.drives); // while it's busy there are none, so then it waits
  if (now.vpn) fillVpn(now.vpn, now.isComing);
  sessionStorage.halfway = now.halfway || now.steps.some((step) => step.state !== "done") ? "yes" : ""; // a note for Apps
  sessionStorage.left = parts.includes(left) ? "yes" : ""; // and one for Apps and VPN, so you can get back here
  title.classList.toggle("done", parts.includes(left));
  if (parts.includes(left)) checkLeft();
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

// Nothing installed yet? Then Windows can be waiting for your Yes. After that you only have to wait.
const meanwhile = ([first]) =>
  !["busy", "waiting"].includes(first.state) || /^[1-9]/.test(first.words)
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

// The line at the top, what it says below that, and which parts of the page you see.
function describe({ can, missing, known, busy, steps, first, halfway }) {
  const done = steps.filter((step) => step.state === "done").length;
  if (busy && findNow(steps) < 0) return ["Getting ready", ""];
  if (busy) return [sayStep(steps[findNow(steps)].name, "busy"), meanwhile(steps), bar, list];
  if (first === "rest") {
    const isWhole = steps.length > 0 && steps.length === done && !missing.length;
    const more = halfway || (can && missing.length) ? [retry] : []; // you can still let it do the others
    const words = "Finish these last things, and Couchstack is ready.";
    if (!isWhole) return ["Your apps are connected", words, left, ...(steps.length ? [old] : []), ...more];
    return ["All five apps are installed and connected", words, left, old, signIn];
  }
  if (steps.length > done) return ["Setup isn't finished yet", `${done} of ${steps.length} steps are done. Fix the first problem, then click Try again.`, list, retry];
  if ((steps.length || sessionStorage.left) && !missing.length) return ["All five apps are installed and connected", "These last things are up to you. Prowlarr and Jellyfin ask for the name and password you created.", left, old];
  if (halfway) return ["Setup isn't finished yet", "It stopped halfway. Click Try again, and it goes on from there.", retry];
  if (!can && first === "apps") return ["Welcome to Couchstack", "Couchstack can only install the apps for you on Windows."];
  if (!can) return ["This only works on Windows", ""];
  if (!missing.length && first === "apps") return ["Welcome to Couchstack", "All five apps are on this PC already, so you only have to connect them.", ready];
  if (!missing.length) return ["You have all five already", "Apps shows what each one needs. If setup stopped halfway last time, click Finish setup.", ready];
  const here = five.filter((name) => !missing.includes(name));
  const inWords = (names) => new Intl.ListFormat("en").format(names); // Radarr, Sonarr, and Jellyfin
  const words = [
    here.length && `You have ${inWords(here)} already, so this only installs the others. Existing passwords stay the same.`,
    known.length && `Can't reach ${inWords(known)} anymore. If ${known.length === 1 ? "it's" : "they're"} uninstalled, continue. If not, open ${known.length === 1 ? "it" : "them"} first, or you'll get a second one.`,
  ];
  return [first === "apps" ? "Welcome to Couchstack" : "Set it all up", words.filter(Boolean).join(" "), form];
}

function show(...parts) {
  for (const part of [form, bar, list, left, old, signIn, retry, ready]) part.hidden = !parts.includes(part);
}

// How far it is. The first step says "3 of 5 installed", so the bar moves during that one too. It always goes on to just
// before the next stop, and style.css makes it slow down on the way. So it never stands still, and never gets there too early.
function drawBar(steps) {
  const at = findNow(steps);
  const [, here, all] = steps[at]?.words?.match(/^(\d+) of (\d+)/) ?? [0, 0, at ? 1 : 5]; // it doesn't count yet in the first second
  bar.querySelector("progress").max = steps.length || 1;
  bar.querySelector("progress").value = at + (Number(here) + 0.9) / all;
  change(bar.querySelector("p"), `Step ${at + 1} of ${steps.length}`);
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

// What's left for you. Your check-up knows if you did it already, and then it gets a checkmark. No answer? Then nothing changes.
async function checkLeft() {
  const cards = await ask("/api/checkup", {}).catch(() => []);
  for (const { id, status, why, wrong, button, tip, address, todo } of cards) {
    const card = left.querySelector(`[data-card="${id}"]`);
    if (!card) continue;
    const [name, words, link] = card.querySelectorAll("h3, p, a");
    card.first ??= [name.textContent, [...words.childNodes], link.getAttribute("href"), link.textContent]; // what the page says at first
    const [plan, ...rest] = card.first;
    const isDone = status === "ok";
    const isLost = Boolean(why?.includes("If you use it")); // it needs qBittorrent, and that isn't connected
    const noIdea = status === "unknown" && !isLost && `Can't check your ${id === "vpn" ? "VPN" : "search sites"}`; // an app is closed
    change(name, isDone ? card.dataset.done : isLost ? "Connect qBittorrent" : noIdea || (todo ?? plan)); // todo: one site is in, and it isn't enough yet
    card.classList.toggle("done", isDone);
    card.classList.toggle("extra", isLost);
    if (isLost) send(card, "Without it, Couchstack can't show your download progress or check your VPN.", "setup.html", "Open Apps");
    else if (button) send(card, wrong, "checkup.html", "Open Setup"); // Setup has a button that fixes this
    else if (tip) send(card, tip, address, "Open Prowlarr");
    else if (noIdea) send(card, why, "setup.html", "Open Apps");
    else send(card, ...rest);
  }
  if (!left.querySelector("[data-card]:not(.done)")) sessionStorage.left = ""; // both done? Then no page has to send you back here
  const isFirst = !go.hidden;
  if (isFirst) {
    // The first time, there can be a card for an app you don't use. And the third card is only there when something is wrong.
    for (const card of left.querySelectorAll("[data-card]")) card.hidden = cards.length > 0 && !cards.some(({ id }) => id === card.dataset.card);
    const wrong = [...new Set(cards.filter(({ id, status, later }) => status === "problem" && !later && !["vpn", "sites"].includes(id)).map((one) => one.wrong))];
    check.classList.toggle("later", !wrong.length);
    change(check.querySelector("h3"), wrong.length > 1 ? `Fix ${wrong.length} more things` : "Fix one more thing");
    change(check.querySelector("p"), wrong.join(" "));
  }
  // The bright button is what you do next. Is there nothing left to do? Then that's the big one at the bottom.
  const next = left.querySelector(isFirst ? "li:not(.done, .extra, .later, [hidden])" : "li:not(.done, .extra)");
  for (const button of left.querySelectorAll("a")) button.classList.toggle("quiet", button.parentElement !== next);
  if (!isFirst) return;
  const isReady = cards.length > 0 && !next;
  change(title, isReady ? "Couchstack is ready" : said[0]);
  change(message, isReady ? "" : said[1]);
  start.textContent = isReady ? "Start using Couchstack" : "Skip this for now";
  start.classList.toggle("quiet", !isReady);
}

function send(card, words, href, textContent) {
  card.querySelector("p").replaceChildren(...[words].flat());
  Object.assign(card.querySelector("a"), { href, textContent, target: href.endsWith(".html") ? "" : "_blank" }); // our own pages stay in this window
}

// There's a VPN on this PC already. Is it Proton? Then there's nothing to get. Is it another one? Two can get in each other's
// way, so then you have to ask for Proton yourself.
function fillVpn(name, isComing) {
  const box = form.proton;
  const words = yours.querySelector("p");
  const isProton = name === "Proton VPN";
  box.parentElement.hidden = isProton;
  if (isProton) {
    box.checked = false;
    words.textContent = `Proton VPN is ${isComing ? "still installing" : "on this PC already"}.`;
    left.querySelector("[data-card=vpn] p").textContent = isComing ? "Proton VPN is still installing. The VPN page shows when it's ready." : "Proton VPN is installed. Sign in to it and connect.";
  } else if (!yours.dataset.name) {
    box.checked = false;
    words.textContent = `${name} is on this PC already, so you can use that one. Proton VPN is recommended, and needs a paid plan.`;
  }
  yours.dataset.name = name; // the page asks more than once, and what you clicked has to stay
}

// A line for each drive, and the one with the most room is picked. Is there only one? Then there's nothing to ask.
function fillDrives(all) {
  const inGB = (bytes) => Math.floor(bytes / 1024 ** 3);
  if (all.length === 1) drives.querySelector("h3").textContent = `Your movies and shows go to ${all[0].name}\\data. That drive has ${inGB(all[0].free)} GB left.`;
  for (const { name, free } of all) {
    const label = document.createElement("label");
    const dot = document.createElement("input");
    dot.type = "radio";
    dot.name = "drive";
    dot.value = name;
    dot.checked = all.every((other) => other.free <= free);
    label.className = "tick";
    label.hidden = all.length === 1;
    label.append(dot, `${name}\\data, ${inGB(free)} GB free`);
    drives.append(label);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = event.submitter;
  const problemLine = form.querySelector(".problem");
  button.disabled = true; // right away, so pressing Enter twice starts it once
  button.textContent = "Loading...";
  say(problemLine, "");
  try {
    await look(Object.fromEntries(new FormData(form)));
    form.password.value = ""; // nobody keeps it, and that goes for this page too
    title.focus(); // the button you pressed is gone. So the keyboard waits on the line that says how it goes
  } catch (problem) {
    say(problemLine, problem.message);
    problemLine.scrollIntoView({ block: "nearest" }); // it's below the button, so it can be outside your window
  }
  button.disabled = false;
  button.textContent = "Set it all up";
  if (document.activeElement === document.body) button.focus({ preventScroll: true }); // it lost your keyboard while it was off
});

for (const button of [retry, halfway]) {
  button.addEventListener("click", () => {
    const isNew = button.textContent === "Install what's missing"; // then nothing ran before, or it got to the end
    title.textContent = isNew ? "Install what's missing" : "Finish setup";
    say(message, isNew ? "Apps you have already keep their own passwords." : "It goes on where it stopped. Use the same drive as last time.");
    if (!isNew) form.querySelector("#login h3").textContent = "Enter the name and password you created here last time.";
    title.classList.remove("done");
    show(form);
    go.hidden = mine.hidden = true;
    form.querySelector("input:invalid").focus(); // on to the first box that's still empty
  });
}

// From here on it's the whole app, with the menu.
start.addEventListener("click", async () => {
  await ask("/api/first", { step: "over" });
  if (old.hidden) sessionStorage.left = ""; // you connected them yourself, so there's no list to come back to
  location.href = "index.html";
});

// Something went wrong, and nothing up there caught it? Then say what. Was it busy? Then ask again, because a PC that
// falls asleep halfway loses one question.
addEventListener("unhandledrejection", ({ reason }) => {
  title.classList.remove("busy", "done");
  if (title.textContent !== reason.message) title.textContent = reason.message;
  if (!list.children.length) return;
  say(message, "");
  show(); // nothing moves while it isn't running
  setTimeout(look, 1000);
});

// Prowlarr opens next to this page. So when you come back, look if there's one more to check off.
addEventListener("focus", () => left.hidden || checkLeft());
setInterval(() => go.hidden || document.hidden || checkLeft(), 10_000); // a site needs a moment to get from Prowlarr to Radarr
look();
