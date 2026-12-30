// The check-up: what's wrong with my setup, and how do I fix it?
import { ask, copy, say } from "./ask.js";
import "./newer.js";

const title = document.querySelector("#title");
const problems = document.querySelector("#problems");
const skipped = document.querySelector("#skipped");
const later = document.querySelector("#later");
const calm = document.querySelector("#calm");
const fine = document.querySelector("#fine");
const again = document.querySelector("#again");
let results = [];

// While it looks or fixes something, the cards you see are from the last time. So they're off.
const setBusy = (isBusy) => (again.disabled = problems.inert = later.inert = isBusy);

async function check() {
  setBusy(true);
  title.textContent = "Checking your setup...";
  title.className = "busy";
  calm.hidden = true; // that was about last time
  try {
    results = await ask("/api/checkup", {});
    draw();
  } catch (problem) {
    title.textContent = problem.message;
  }
  title.className = "";
  again.hidden = false;
  setBusy(false);
}

function draw() {
  const having = (status) => results.filter((one) => one.status === status);
  // Movies and shows on one drive, and it's full? Then that's one card.
  const wrong = having("problem").filter((one, i, all) => all.findIndex((other) => other.wrong === one.wrong) === i);
  const now = wrong.filter((one) => !one.later);
  const canWait = wrong.filter((one) => one.later);
  const unknown = having("unknown");
  const good = having("ok");

  title.textContent = headline(now.length, canWait.length, unknown.length);
  problems.replaceChildren(...now.map(makeCard));

  skipped.hidden = unknown.length === 0;
  skipped.querySelector("div").replaceChildren(...groupByWhy(unknown).map(makeSkipped));

  later.hidden = canWait.length === 0;
  later.querySelector("div").replaceChildren(...canWait.map(makeCard));

  // Everything good? Then one line says so. The whole list is behind a click, for who wants to see it.
  calm.hidden = good.length === 0 || good.length < results.length;
  fine.hidden = good.length === 0;
  fine.querySelector("summary").textContent = `See what's good (${good.length})`;
  fine.querySelector("ul").replaceChildren(...good.map(makeLight));
}

function headline(now, canWait, unknown) {
  if (!results.length) return "Nothing to check yet. Add your apps first.";
  if (now) return `${now === 1 ? "One thing" : `${now} things`} to fix${canWait ? " first" : ""}`;
  if (unknown) return "Couldn't check everything";
  if (canWait) return "Nothing you need to fix now";
  return "Everything is set up right";
}

function makeCard(result) {
  const card = copy("problem");
  card.querySelector("h3").textContent = result.wrong;
  card.querySelector(".why").textContent = result.why;

  showSteps(card.querySelector("ol"), result.steps);
  const more = card.querySelector("details"); // what only a few people need stays shut
  more.hidden = !result.more;
  more.querySelector("summary").textContent = result.more?.title;
  showSteps(more.querySelector("ol"), result.more?.steps);
  if (result.address) {
    const link = card.querySelector("a");
    link.href = result.address;
    if (result.address.endsWith(".html")) link.target = ""; // a page of our own, so stay in this window
    say(link, `${result.address.endsWith(".html") ? "Go to" : "Open"} ${result.app}`);
  }
  say(card.querySelector(".says"), result.says);
  say(card.querySelector(".problem"), result.failed);
  const button = card.querySelector("button");
  say(button, result.button);
  button.addEventListener("click", () => fix(result, button));
  card.querySelector(".buttons").hidden = !result.address && !result.button; // nothing to press? Then no empty row
  return card;
}

function showSteps(list, steps = []) {
  list.replaceChildren(...steps.map((step) => makeText("li", step)));
  list.hidden = steps.length === 0;
}

// Press the button, and the middleman fixes it and looks again. Only what it sees then counts.
async function fix(result, button) {
  title.textContent = button.textContent = "Working on it...";
  title.className = "busy";
  title.focus({ preventScroll: true }); // the button is about to go. So the keyboard waits on the line that says how it went
  setBusy(true); // one at a time
  try {
    const now = await ask("/api/fix", { id: result.id });
    if (now.status === "problem" && now.wrong === result.wrong) now.failed = "That didn't help."; // another problem? Then that's what to look at
    results = results.map((one) => (one.id === now.id ? now : one));
  } catch (problem) {
    result.failed = `That didn't work. ${problem.message}`;
  }
  title.className = "";
  setBusy(false);
  draw();
  if (results.find((one) => one.id === result.id).status === "ok") title.textContent = `That worked. ${title.textContent}`;
}

// One closed app stops a few checks at once. Say it one time, with all of them behind it.
function groupByWhy(unknown) {
  const groups = new Map();
  for (const { why, name } of unknown) groups.set(why, [...(groups.get(why) ?? []), name]);
  return [...groups];
}

// Does it send you to Apps? Then the card gets a button that goes there.
function makeSkipped([why, names]) {
  const there = why.includes("under Apps") && { app: "Apps", address: "setup.html" };
  return makeCard({ wrong: why, why: `Skipped: ${names.join(", ")}.`, ...there });
}

function makeLight(result) {
  const item = makeText("li", result.name);
  item.className = "on";
  return item;
}

function makeText(kind, text) {
  const element = document.createElement(kind);
  element.textContent = text;
  return element;
}

again.addEventListener("click", check);
check();
