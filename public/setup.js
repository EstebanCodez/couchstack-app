// The first screen you see: which apps are on this PC, and what does each one still need?
import { ask, copy, loading, say } from "./ask.js";
import "./newer.js";

const list = document.querySelector("#apps");
const message = document.querySelector("#message");
const missing = document.querySelector("#missing");
const again = document.querySelector("#again");
const next = document.querySelector("#next");
const onward = document.querySelector("#onward");
const back = document.querySelector("#back");
const isFirst = document.querySelector("nav").matches(".first"); // your first time? Then there's no menu yet, see server/first.js

async function look(event) {
  again.textContent = "Refreshing...";
  again.disabled = true;
  list.inert = true; // most rows get made again, so don't type in them now
  if (!list.children.length) loading(message, "Scanning this PC..."); // later the button says it
  try {
    const apps = await ask("/api/find", {});
    const rows = [...list.children];
    for (const row of rows) say(row.querySelector(".problem"), ""); // that was before you looked again
    list.replaceChildren(...apps.map((app, i) => (isFilledIn(rows[i], app) ? rows[i] : makeRow(app))));
    count();
  } catch (problem) {
    message.textContent = problem.message;
  }
  again.textContent = "Refresh";
  again.hidden = false;
  again.disabled = false;
  list.inert = false;
  if (event && document.activeElement === document.body) again.focus(); // it was off, so it lost your keyboard
}

// Where your keyboard goes on: the first box that waits for you. None? Then a button.
const nextOne = () => list.querySelector("input:enabled") ?? [next, onward, again].find((one) => !one.hidden);

// Did you type something in this row, and does its app still wait for that? Then the row stays.
const isFilledIn = (row, app) =>
  app.state !== "found" && row?.className === app.state && [...row.querySelectorAll("input:enabled")].some((box) => box.value !== box.defaultValue);

function makeRow(app) {
  const row = copy("app");
  const form = row.querySelector("form");
  row.className = app.state;
  if (app.isHere) row.dataset.here = "yes"; // it's on this PC, or on another one of yours. So there's nothing to install
  row.querySelector("h3").textContent = app.name;
  const open = row.querySelector(".open"); // every app has a page of its own, and this opens it in your browser
  open.href = app.address;
  open.textContent = `Open ${app.name}`;
  open.hidden = app.state !== "found";
  // Not found? Then its address was only a guess. So that's the example now, for one on another PC.
  if (app.state === "missing") form.address.placeholder = `like ${app.address.replace("127.0.0.1", "192.168.1.20")}`;
  else form.address.defaultValue = app.address;
  show(row, app, app);

  // Behind the quiet button is another way to do it. Was that the last one? Then the button goes away.
  const other = row.querySelector(".other");
  const ways = [...app.ways];
  const offer = () => {
    other.hidden = !ways.length;
    other.textContent = ways[0]?.label;
  };
  other.addEventListener("click", () => {
    const way = ways.shift();
    open.hidden = true; // you're filling in a new address, and this one has the old one
    show(row, app, way);
    offer();
    form[way.boxes[0]].focus();
  });
  offer();

  form.addEventListener("submit", (event) => {
    event.preventDefault(); // without this, the page would load again
    connect(app, form, row);
  });
  return row;
}

// One way to do it: a sentence, steps, and boxes to fill in. A box that you don't see is off. Otherwise the browser keeps
// asking you to fill it in, and you can't see where.
function show(row, app, { words, steps, boxes }) {
  if (words) write(row.querySelector(".words p"), words, app);
  row.querySelector("ol").replaceChildren(...steps.map((step) => write(document.createElement("li"), step, app)));
  row.querySelector("ol").hidden = !steps.length;
  for (const box of row.querySelectorAll("input")) {
    box.disabled = !boxes.includes(box.name);
    box.closest("label").hidden = box.disabled;
  }
  row.querySelector("form").hidden = !boxes.length;
  say(row.querySelector(".problem"), ""); // that was about the other boxes
}

// Does it say "Open Radarr in your browser", and does Radarr answer? Then that's a link.
function write(line, words, { name, address, state }) {
  const phrase = `Open ${name} in your browser`;
  const [before, after] = words.split(phrase);
  line.textContent = words;
  if (after === undefined || !["found", "key", "new"].includes(state)) return line;
  const link = Object.assign(document.createElement("a"), { href: address, target: "_blank", textContent: phrase });
  line.replaceChildren(before, link, after);
  return line;
}

async function connect(app, form, row) {
  const button = form.querySelector("button");
  const problemLine = form.querySelector(".problem");
  button.disabled = true;
  button.textContent = "Trying...";
  pauseLooking();
  say(problemLine, "");
  try {
    const found = await ask("/api/connect", { type: app.type, address: app.address, ...Object.fromEntries(new FormData(form)) });
    row.replaceWith(makeRow(found));
    count();
  } catch (problem) {
    say(problemLine, problem.message);
    button.disabled = false;
    button.textContent = "Connect";
  }
  pauseLooking();
  // Are you typing in another box already? Then stay there.
  if (document.activeElement === document.body) (row.isConnected ? button : nextOne()).focus();
}

// Is one of them still trying? Then you can't look again. What that finds would be older than the answer you're waiting for.
function pauseLooking() {
  again.disabled = list.querySelector("form button:disabled") !== null;
}

// One app is enough to go on.
function count() {
  const ready = list.querySelectorAll(".found").length;
  // Did "Set it all up" stop halfway, or is something left for you? Then this brings you back to it.
  next.hidden = !ready || !(sessionStorage.halfway || (sessionStorage.left && !isFirst));
  onward.hidden = !isFirst || !ready;
  onward.textContent = ready === 5 ? "Continue" : `Continue with ${ready} of 5`;
  onward.classList.toggle("quiet", !next.hidden);
  next.textContent = sessionStorage.halfway ? "Finish setup" : "See what's left";
  document.querySelector("#open").hidden = !list.querySelector(".missing");
  // One you uninstalled counts as closed. The first time you came here to connect them yourself, so then it's only for who has none.
  missing.hidden = (isFirst && ready > 0) || !next.hidden || !list.querySelector(".missing, .new, .closed:not([data-here])");
  missing.querySelector("a").classList.toggle("quiet", ready > 0); // with one app you can go on, so it doesn't have to shout
  back.hidden = !isFirst || !next.hidden || !missing.hidden || ready === 5; // they all go to the same page
  // One bright button is enough. Can you go on? Then that's the one, and not the ones in the list.
  for (const button of list.querySelectorAll("form button")) button.classList.toggle("quiet", !next.hidden || !onward.hidden || (!missing.hidden && !ready));
  if (ready === 5 || list.querySelectorAll(".missing").length === 5) message.textContent = ""; // the list says it
  else if (ready && sessionStorage.halfway) message.textContent = "Setup isn't finished yet. Connect the apps that ask for it, then click Finish setup.";
  else if (ready) message.textContent = `${ready} of 5 are connected.${isFirst ? " You can skip any you don't use." : ""}`;
  else message.textContent = `None of these are connected ${isFirst ? "yet" : "right now"}.`;
}

onward.addEventListener("click", async () => {
  try {
    await ask("/api/first", { step: "rest" });
    location.href = "fresh.html";
  } catch (problem) {
    message.textContent = problem.message;
  }
});

again.addEventListener("click", look);
look();
