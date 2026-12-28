// "Set it all up for me", for a PC without the five apps. You fill in a form, and then you see how far it is.
import { ask, say } from "./ask.js";
import "./newer.js";

const title = document.querySelector("#title");
const message = document.querySelector("#message");
const form = document.querySelector("#fresh");
const drives = document.querySelector("#drives");
const list = document.querySelector("#steps");
const left = document.querySelector("#left");
const old = document.querySelector("#old");
const retry = document.querySelector("#retry");
const back = document.querySelector("#back");
const ready = document.querySelector("#ready");
const halfway = document.querySelector("#halfway");
const five = [...form.querySelectorAll("li a")].map((link) => link.textContent);

// Asks how far it is, and again every second while it's busy. With what you filled in, it starts first.
async function look(answers) {
  const now = await ask("/api/fresh", answers);
  draw(now);
  if (now.busy) setTimeout(look, 1000);
}

function draw(now) {
  const [headline, words, ...parts] = describe(now);
  if (title.textContent !== headline) title.textContent = headline; // write it once, so it's read out loud once
  say(message, words);
  show(...parts);
  if (now.prowlarr) left.querySelector("[target]").href = now.prowlarr; // yours can be at another door
  list.replaceChildren(...now.steps.map(makeStep));
  if (!form.drive) fillDrives(now.drives); // while it's busy there are none, so then it waits
  sessionStorage.halfway = now.steps.some((step) => step.state !== "done") ? "yes" : ""; // a note for Apps
}

// None of them here yet? Then Windows can be waiting for your Yes. After that it's only downloads, and those can be slow.
const meanwhile = ({ words = "" } = {}) =>
  /^[1-9]/.test(words)
    ? "One of them can take much longer than the others. Leave couchstack open, and use your PC for something else."
    : "Nothing seems to happen? Windows can hide its question behind a flashing shield in the taskbar. Click that, and then Yes.";

// The line at the top, what it says below that, and which parts of the page you see.
function describe({ can, missing, known, busy, steps }) {
  const done = steps.filter((step) => step.state === "done").length;
  if (busy) return [`Setting it all up. ${done} of ${steps.length} done.`, done ? "" : meanwhile(steps[0]), list];
  if (steps.length > done) return [`Not finished yet. ${done} of ${steps.length} done.`, "Start with the first problem, and do what it says. Then try again, with the same name, password and drive. What's done stays done.", list, retry, back];
  if (steps.length && !missing.length) return ["All five are set up and connected", "The last steps are yours. Prowlarr and Jellyfin ask for the name and password you made up.", left, old];
  if (!can) return ["This only works on Windows", "", back];
  if (!missing.length) return ["You have all five already", "The page Apps says what each one needs. Did it stop halfway last time? Then do it once more, with the same name, password and drive.", ready];
  const here = five.filter((name) => !missing.includes(name));
  const inWords = (names) => new Intl.ListFormat("en").format(names); // Radarr, Sonarr, and Jellyfin
  const words = [
    here.length && `You have ${inWords(here)} already, so this only gets the others. Do yours have a password? That one stays.`,
    known.length && `I can't reach ${inWords(known)} anymore. Uninstalled? Then go on. Only closed, in Docker for example? Then open that first, or you get a second one.`,
  ];
  return ["Set it all up for me", words.filter(Boolean).join(" "), form];
}

function show(...parts) {
  for (const part of [form, list, left, old, retry, back, ready]) part.hidden = !parts.includes(part);
}

// The same lights as on your main page. The word is for whoever can't tell the colors apart.
function makeStep({ name, state, words = "" }) {
  const line = document.createElement("li");
  line.className = { done: "on", problem: "off" }[state] ?? state;
  line.textContent = `${name}: ${state}. ${words}`;
  return line;
}

// A line for each drive, and the one with the most room is picked. Is there only one? Then there's nothing to ask.
function fillDrives(all) {
  const inGB = (bytes) => Math.floor(bytes / 1024 ** 3);
  if (all.length === 1) drives.querySelector("h3").textContent = `Your films and shows go to ${all[0].name}\\data. That drive has ${inGB(all[0].free)} GB left.`;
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
  button.disabled = true; // straight away, so pressing Enter twice starts it once
  button.textContent = "One moment...";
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
    title.textContent = "Do it once more";
    say(message, "Use the same name, password and drive as last time. What's done stays done.");
    form.querySelector("#login h3").textContent = "Fill in the name and password that you made up here last time.";
    show(form);
    form.querySelector("input:invalid").focus(); // on to the first box that's still empty
  });
}

// Something went wrong, and nothing up there caught it? Then say what. Was it busy? Then ask again, because a PC that
// falls asleep halfway loses one question.
addEventListener("unhandledrejection", ({ reason }) => {
  if (title.textContent !== reason.message) title.textContent = reason.message;
  if (list.children.length) setTimeout(look, 1000);
});
look();
