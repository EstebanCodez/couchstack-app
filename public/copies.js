// Pick another copy: every copy there is, with how big it is and how many people share it.
import { ask, loading, say } from "./ask.js";
import "./menu.js";
import "./newer.js";

const params = new URLSearchParams(location.search);
const [kind, number] = [params.get("kind"), Number(params.get("number"))];
const part = (name) => document.querySelector(name);
const [message, list, season, quality, sort, again, more] = ["#message", "#list", "#season", "#quality", "#sort", "#again", "#more"].map(part);
const atFirst = 20;
let found; // what the middleman said last
let showsAll = false;
let asks = 0;

const orders = {
  best: () => 0, // it's in that order already
  seeders: (a, b) => (b.seeders ?? -1) - (a.seeders ?? -1),
  small: (a, b) => a.bytes - b.bytes,
};

// "4K web" is 4K. A DVD has no number in front, so that one is Other.
const sharpness = (copy) => /^(4K|\d+p)/.exec(copy.quality)?.[0] ?? "Other";
const linesOf = (name) => (name === "4K" ? 2160 : parseInt(name) || 0);

async function load(isAgain = false) {
  const mine = ++asks;
  const hadKeyboard = document.activeElement === again; // a button that's off loses it
  list.replaceChildren();
  more.hidden = part("#help").hidden = quality.hidden = sort.hidden = true;
  again.disabled = true;
  loading(message, "Searching your sites... This can take a minute or two.");
  try {
    const answer = await ask("/api/copies", { kind, number, season: Number(season.value), again: isAgain });
    if (mine !== asks) return; // you picked another season in the meantime
    found = answer;
    showsAll = false;
    part("#title").textContent = found.year ? `${found.title} (${found.year})` : found.title;
    season.replaceChildren(...found.seasons.map((one) => new Option(`Season ${one.number}`, one.number)));
    season.value = found.season ?? "";
    season.hidden = found.seasons.length < 2;
    const count = found.copies.length;
    fillQualities();
    message.textContent = count ? countWords() : "No site has a copy of this right now. Try again tomorrow.";
    part("#help").hidden = !count;
    sort.hidden = count < 2;
    draw();
  } catch (problem) {
    if (mine !== asks) return;
    message.textContent = problem.message;
  }
  again.hidden = again.disabled = false;
  if (hadKeyboard && document.activeElement === document.body) again.focus();
}

// Only the ones that are really there. Did you pick one already? Then it stays, if the new list has it too.
function fillQualities() {
  const picked = quality.value;
  const all = [...new Set(found.copies.map(sharpness))].sort((a, b) => linesOf(b) - linesOf(a));
  quality.replaceChildren(new Option("Any quality", ""), ...all.map((name) => new Option(name, name)));
  quality.value = all.includes(picked) ? picked : "";
  quality.hidden = all.length < 2;
}

const chosen = () => found.copies.filter((copy) => !quality.value || sharpness(copy) === quality.value);

function countWords() {
  const [some, all] = [chosen().length, found.copies.length];
  if (some < all) return `${some} of ${all} copies.`;
  return `${all} ${all === 1 ? "copy" : "copies"} found.`;
}

function draw() {
  const copies = chosen().sort(orders[sort.value]);
  list.replaceChildren(...(showsAll ? copies : copies.slice(0, atFirst)).map(makeRow));
  more.hidden = showsAll || copies.length <= atFirst;
}

function makeRow(copy) {
  const row = part("#copy").content.firstElementChild.cloneNode(true);
  const [title, button] = [row.querySelector("h3"), row.querySelector("button")];
  const seeders = copy.seeders === null ? null : `${copy.seeders} ${copy.seeders === 1 ? "seeder" : "seeders"}`;
  title.textContent = [copy.episodes, copy.quality].filter(Boolean).join(", ");
  row.querySelector(".facts").textContent = [copy.size, seeders, copy.video, copy.language].filter(Boolean).join(", ");
  row.querySelector(".name").textContent = copy.name;
  say(row.querySelector(".warning"), copy.warning);
  button.ariaDescribedByElements = [title, row.querySelector(".facts")];
  if (copy.now) {
    const now = document.createElement("p");
    now.className = "now";
    now.textContent = copy.now === "here" ? "Already in library" : "Downloading";
    button.replaceWith(now);
  }
  button.addEventListener("click", () => pick(copy, row));
  return row;
}

async function pick(copy, row) {
  const mine = asks;
  const buttons = [...list.querySelectorAll("button"), again, season, quality, sort, more]; // one at a time
  const [button, problem] = [row.querySelector("button"), row.querySelector(".problem")];
  for (const one of buttons) one.disabled = true;
  button.textContent = "Starting...";
  say(problem, "");
  try {
    const { words, coming } = await ask("/api/pick", { kind, number, season: found.season, list: found.list, id: copy.id });
    for (const one of found.copies) if (one.now === "coming" && !coming.includes(one.name)) delete one.now;
    copy.now = "coming";
    draw();
    message.textContent = `${words} You can follow it under Search.`;
    message.focus(); // the button is gone, so the keyboard waits here. You see the words too, because the page goes there
  } catch (error) {
    say(problem, error.message);
  }
  for (const one of buttons) one.disabled = false;
  button.textContent = "Get this one";
  if (mine === asks && button.isConnected) button.focus();
}

sort.addEventListener("change", () => draw());
quality.addEventListener("change", () => {
  showsAll = false;
  draw();
  message.textContent = countWords();
});
let soon; // with the arrow keys you pass every season on the way. Only the one where you stop counts
season.addEventListener("change", () => {
  asks++; // the list for the last one can still come in, and it would put that one back
  clearTimeout(soon);
  soon = setTimeout(() => load(), 600);
});
again.addEventListener("click", () => load(true));
more.addEventListener("click", () => {
  showsAll = true;
  draw();
  const next = [...list.children].slice(atFirst).map((row) => row.querySelector("button")).find(Boolean);
  (next ?? message).focus(); // the button you pressed is gone. Go on with the first new one
});
load();
