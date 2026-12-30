// The first screen you see: which apps are on this PC, and what does each one still need?
import { ask, copy, loading, say } from "./ask.js";
import "./newer.js";

const list = document.querySelector("#apps");
const message = document.querySelector("#message");
const missing = document.querySelector("#missing");
const again = document.querySelector("#again");
const next = document.querySelector("#next");
const onward = document.querySelector("#onward");
const isFirst = document.querySelector("nav").matches(".first"); // your first time? Then there's no menu yet, see server/first.js

async function look(event) {
  const button = event?.target ?? again;
  const place = [...list.children].indexOf(button.closest("li")); // which row it's in
  button.textContent = "Refreshing..."; // the message is all the way at the top, so you can miss that one
  again.disabled = true;
  list.inert = true; // most rows get made again, so don't type in them now
  loading(message, "Scanning this PC...");
  try {
    const apps = await ask("/api/find", {});
    const rows = [...list.children];
    for (const row of rows) say(row.querySelector(".problem"), ""); // that was before you looked again
    list.replaceChildren(...apps.map((app, i) => (isFilledIn(rows[i], app) ? rows[i] : makeRow(app))));
    count();
  } catch (problem) {
    message.textContent = problem.message;
  }
  button.textContent = "Refresh";
  again.hidden = false;
  again.disabled = false;
  list.inert = false;
  if (event && document.activeElement === document.body) (button === again ? again : nextOne(list.children[place])).focus(); // it was off, or it's gone
}

// Where your keyboard goes on: the first box or button that waits for you, in this row or else in the whole list.
// None? Then the ones at the bottom.
const waiting = "input:enabled, .look:not([hidden])";
const nextOne = (row) => row?.querySelector(waiting) ?? list.querySelector(waiting) ?? [next, onward, again].find((one) => !one.hidden);

// Did you type something in this row, and does its app still wait for that? Then the row stays.
const isFilledIn = (row, app) =>
  app.state !== "found" && row?.className === app.state && [...row.querySelectorAll("input:enabled")].some((box) => box.value !== box.defaultValue);

function makeRow(app) {
  const row = copy("app");
  const form = row.querySelector("form");
  row.className = app.state;
  row.querySelector("h3").textContent = app.name;
  const open = row.querySelector(".open"); // every app has a page of its own, and this opens it in your browser
  open.href = app.address;
  open.textContent = `Open ${app.name}`;
  open.hidden = app.state !== "found";
  row.querySelector(".look").addEventListener("click", look);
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
  row.querySelector(".look").hidden = !steps.length || boxes.length > 0; // steps, and nothing to fill in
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
  const isTrying = list.querySelector("form button:disabled") !== null;
  for (const button of document.querySelectorAll(".look")) button.disabled = isTrying;
}

// One app is enough to go on.
function count() {
  const ready = list.querySelectorAll(".found").length;
  next.hidden = ready === 0 || !(sessionStorage.halfway || sessionStorage.left); // did "Set it all up for me" stop halfway, or is something left for you? Then this brings you back to it
  onward.hidden = !isFirst || !ready;
  onward.textContent = ready === 5 ? "Continue" : `Continue with ${ready} of 5`;
  onward.classList.toggle("quiet", !next.hidden);
  next.textContent = sessionStorage.halfway ? "Finish setup" : "See what's left";
  document.querySelector("#open").hidden = !list.querySelector(".missing");
  missing.hidden = isFirst || !next.hidden || !list.querySelector(".missing, .closed, .new"); // one you uninstalled counts as closed
  missing.querySelector("a").classList.toggle("quiet", ready > 0); // with one app you can go on, so it doesn't have to shout
  if (ready === 5) message.textContent = ""; // the green lights say it
  else if (ready && sessionStorage.halfway) message.textContent = "Setup isn't finished yet. If the last page asked you to connect an app here, do that first. Then click Finish setup at the bottom.";
  else if (ready) message.textContent = `${ready} of 5 are ready. You can skip any you don't use.`;
  else if (list.querySelectorAll(".missing").length === 5) message.textContent = "None of the five apps are on this PC yet.";
  else message.textContent = "None of them are ready yet. Each one shows what it needs.";
}

onward.addEventListener("click", async () => {
  await ask("/api/first", { step: "rest" });
  location.href = "fresh.html";
});

again.addEventListener("click", look);
look();
