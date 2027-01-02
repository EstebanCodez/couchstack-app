// The check-up: what's wrong with my setup, and how do I fix it?
import { ask, copy, say } from "./ask.js";
import "./newer.js";

const title = document.querySelector("#title");
const problems = document.querySelector("#problems");
const skipped = document.querySelector("#skipped");
const later = document.querySelector("#later");
const fine = document.querySelector("#fine");
const again = document.querySelector("#again");
const back = document.querySelector("#back");
const isFirst = document.querySelector("nav").matches(".first"); // your first time? Then this page is one of the last things
let results = [];

// While it looks or fixes something, the cards you see are from the last time. So they're off.
const setBusy = (isBusy) => (again.disabled = problems.inert = later.inert = isBusy);

async function check(event) {
  setBusy(true);
  title.textContent = "Checking your setup...";
  title.className = "busy";
  try {
    results = await ask("/api/checkup", {});
    draw();
  } catch (problem) {
    title.textContent = problem.message;
  }
  title.className = "";
  again.hidden = false;
  setBusy(false);
  if (event && document.activeElement === document.body) again.focus(); // it was off, so it lost your keyboard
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
  // One closed app stops a few checks at once. So say it one time.
  skipped.querySelector("div").replaceChildren(...[...new Set(unknown.map((one) => one.why))].map(makeSkipped));

  later.hidden = canWait.length === 0;
  later.querySelector("div").replaceChildren(...canWait.map(makeCard));

  // What's good is behind a click, for who wants to see it.
  fine.hidden = good.length === 0;
  fine.querySelector("summary").textContent = `See what's good (${good.length})`;
  fine.querySelector("ul").replaceChildren(...good.map(makeLight));

  // One bright button: the first one that fixes something. Is it your first time, and is there nothing left to fix now? Then
  // it's the one that brings you back.
  const isDone = now.length === 0;
  back.textContent = isDone ? "Continue" : "Back";
  back.classList.toggle("quiet", !isDone);
  const first = isFirst && isDone ? null : document.querySelector(".card .buttons :is(button, a):not([hidden])");
  for (const button of document.querySelectorAll(".card .buttons :is(button, a)")) button.classList.toggle("quiet", button !== first);
}

function headline(now, canWait, unknown) {
  if (!results.length) return "Nothing to check yet. Connect your apps first, under Apps.";
  if (now) return `${now === 1 ? "One thing" : `${now} things`} to fix${canWait ? " first" : ""}`;
  if (unknown) return "Couldn't check everything";
  if (canWait) return `${canWait === 1 ? "One thing" : `${canWait} things`} that can wait`;
  return "Everything is set up right";
}

function makeCard(result) {
  const card = copy("problem");
  card.querySelector("h3").textContent = result.wrong.replace(/\.$/, ""); // it's a title here
  say(card.querySelector(".why"), result.why);

  showSteps(card.querySelector("ol"), result.steps);
  const more = card.querySelector("details"); // what only a few people need stays shut
  more.hidden = !result.more;
  more.querySelector("summary").textContent = result.more?.title;
  showSteps(more.querySelector("ol"), result.more?.steps);
  if (result.address) {
    const link = card.querySelector("a");
    link.href = result.address;
    if (result.address.endsWith(".html")) link.target = ""; // a page of our own, so stay in this window
    say(link, `Open ${result.app}`);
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
    if (now.status === "problem" && now.wrong === result.wrong) now.failed = "This isn't fixed yet. Wait a minute, then click Check again."; // another problem? Then that's what to look at
    results = results.map((one) => (one.id === now.id ? now : one));
  } catch (problem) {
    result.failed = `This isn't fixed yet. ${problem.message}`;
  }
  title.className = "";
  setBusy(false);
  draw();
  if (results.find((one) => one.id === result.id).status !== "ok") return;
  title.textContent = `That worked. ${title.textContent}`;
  title.scrollIntoView({ block: "nearest" }); // the card is gone, and you can be all the way down
}

// "Radarr doesn't answer. Give it two minutes." The first sentence is the title. Does it send you to Apps? Then the card gets
// a button that goes there.
function makeSkipped(words) {
  const [wrong, ...rest] = words.split(/(?<=\.) /);
  return makeCard({ wrong, why: rest.join(" "), ...(words.includes("Apps") && { app: "Apps", address: "setup.html" }) });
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
