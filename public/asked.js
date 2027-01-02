// The lights, the red notes and the list of what you asked for.
import { ask, copy, onPhone, say, showPoster } from "./ask.js";
import { isOnTop, rex, tell as tellTop } from "./going.js";
import { fly, glide, isCalm } from "./move.js";
export { rex };

const lights = document.querySelector("#lights");
const notes = document.querySelector("#notes");
const asked = document.querySelector("#asked");
const downloads = document.querySelector("#downloads");
const results = document.querySelector("#results");

let asks = 0;
let shown = 0; // the answer that's on the page now
export async function refresh() {
  const mine = ++asks;
  try {
    draw(await ask("/api/status", null, 15), mine);
  } catch (problem) {
    draw({ lights: [], notes: [{ title: "Can't load your downloads", words: problem.message }], asked: null }, mine);
  }
}

// Is it different from last time? If not, don't draw it again under somebody's mouse, or read it out loud again.
const drawn = new Map();
function isNew(name, now) {
  const text = JSON.stringify(now);
  if (text === drawn.get(name)) return false;
  drawn.set(name, text);
  return true;
}

function draw(status, mine) {
  if (mine < shown) return; // answers can arrive in the wrong order. This one is older than what's on the page
  shown = mine;
  if (isNew("lights", status.lights)) lights.replaceChildren(...status.lights.map(makeLight));
  if (isNew("notes", status.notes)) notes.replaceChildren(...status.notes.map(makeNote));
  const isLost = (app) => !status.asked || status.notes.some(({ title }) => [`${app} doesn't answer`, `Can't load your downloads from ${app}`].includes(title));
  if (!status.asked) return; // no answer, so leave the old list there
  coming = status.asked;
  tellTop(coming, { movie: isLost("Radarr"), show: isLost("Sonarr") }, drawDownloads);
  drawDownloads();
  hurry(coming);
  document.querySelector("#nothing").hidden = status.lights.length > 0; // no app, so nothing to find movies with
  const from = ["Radarr", "Sonarr"].filter((app) => status.lights.some(({ name }) => name === app)).join(" and ");
  say(document.querySelector("#rest"), status.more ? `And ${status.more} more, in ${from}.` : "");
}

// Downloaded, and not in your Library yet? Radarr and Sonarr only look for that once a minute, and Jellyfin waits a minute too.
// So tell them to do it now. Jellyfin also has to know when it's a new episode of something it has already.
function hurry(items) {
  const tell = (what) => ask("/api/hurry", what).catch(() => {});
  for (const { kind, state, second = state, percent } of items) if (second === "waiting" && percent === 100) tell({ kind });
  const [newest] = items.filter(({ second }) => !second).map(({ came }) => came).filter((came) => Date.now() - new Date(came) < anHour).sort().reverse();
  if (newest) tell({ isIn: true, came: newest });
}

// Here's what's coming in. What you have is in your Library. Jellyfin gets an hour to find something new, before you have to do something about it.
let coming = [];
const anHour = 60 * 60 * 1000;
const isComing = ({ state, second, came }) => (state === "unseen" ? Date.now() - new Date(came ?? 0) > anHour : state !== "ready" || second);
function drawDownloads() {
  // Is a mouse button down on it? Then wait for the next round. A click on a row that's gone isn't a click.
  const list = coming.filter((item) => isComing(item) && !isOnTop(item));
  if (!asked.matches(":active")) {
    sendOff();
    if (isNew("asked", list)) drawList(list);
  }
  const isEmpty = !list.length && document.querySelector("#going").hidden;
  if (downloads.hidden !== isEmpty && !results.matches(":active")) glide([...results.children], () => (downloads.hidden = isEmpty));
}

// Only a row with something new in it gets made again. Was the keyboard on that one? Then put it back: on the same button,
// or else on that row. It can be on top now too.
function drawList(items) {
  const old = document.activeElement;
  const id = old.closest("#asked li")?.id;
  const idOf = ({ kind, number }) => `${kind}-${number}`;
  for (const row of [...asked.children]) if (!items.some((item) => idOf(item) === row.id)) row.remove();
  items.forEach((item, i) => {
    let row = document.getElementById(idOf(item));
    if (isNew(`row ${idOf(item)}`, item) || !row) {
      const next = makeRow(item);
      row?.replaceWith(next);
      row = next;
    }
    if (asked.children[i] !== row) asked.insertBefore(row, asked.children[i] ?? null);
  });
  if (document.activeElement === old) return; // it's still there
  const row = document.getElementById(id) ?? document.querySelector(`#going[data-id="${id}"]`);
  const same = row?.querySelector(`${old.localName}${old.className && `.${old.className}`}:not([hidden])`) ?? row;
  same?.focus({ preventScroll: true });
}

// Did one of the rows come in? Then its poster goes to your Library.
const lastFile = new Map(); // when it got here
function sendOff() {
  for (const item of coming) {
    const id = `${item.kind}-${item.number}`;
    const old = lastFile.get(id);
    const row = document.getElementById(id);
    if (row && item.came && item.came !== old && !isComing(item)) fly(row.querySelector(".poster"));
    lastFile.set(id, item.came);
  }
}

function makeLight(light) {
  const item = document.createElement("li");
  item.className = light.state;
  item.textContent = light.name === "VPN on" ? "VPN" : light.name; // the green says it's on, like it does for the others
  return item;
}

function makeNote(note) {
  const box = document.createElement("div");
  const title = document.createElement("h3");
  const words = document.createElement("p");
  box.className = "note";
  title.textContent = note.title;
  words.textContent = note.words;
  box.append(title, words);
  return box;
}

function makeRow(item) {
  const row = copy("row");
  row.id = `${item.kind}-${item.number}`;
  row.className = item.state;
  showPoster(item, row);
  row.querySelector("h3").textContent = item.title;
  const words = row.querySelector(".words p");
  words.textContent = item.words;

  say(row.querySelector(".looked"), item.looked);
  const swap = row.querySelector(".swap");
  swap.href = `copies.html?kind=${item.kind}&number=${item.number}`;
  if (["looking", "idle"].includes(item.state)) swap.textContent = "Pick one yourself"; // there's no first one yet
  swap.hidden = onPhone || !canSwap(item);

  const [label, address] = buttonFor(item);
  const button = row.querySelector("button");
  say(button, label);
  button.addEventListener("click", async () => {
    row.focus({ preventScroll: true }); // a button that's off can't hold the keyboard, so the row does
    button.disabled = true;
    words.textContent = item.words;
    try {
      await ask(address, { kind: item.kind, number: item.number });
      if (item.state === "unseen") {
        tell(words, isLooking);
        setTimeout(() => words.textContent === isLooking && (words.textContent = item.words), 300_000); // those few minutes are over
      }
      await refresh();
    } catch (problem) {
      const here = document.getElementById(row.id) ?? row; // maybe this row got made again while you waited
      tell(here.querySelector(".words p"), problem.message);
    }
    button.disabled = false; // nothing new to draw? Then this row stays, and you can press again
  });
  return row;
}

const isLooking = "Jellyfin is looking now. This can take a few minutes.";

// How it went, in the row. An alert, so a screen reader says it out loud too.
function tell(line, text) {
  line.role = "alert";
  line.textContent = text;
}

// Something you have already is on the Library page, and you can swap it there.
const canSwap = ({ state, kind, second }) => ["looking", "downloading", "stuck"].includes(state) || (state === "idle" && kind === "movie") || second;

// What the button says, and what it asks. Most rows don't need one, and a phone never gets one.
function buttonFor(item) {
  if (onPhone) return [];
  if (item.state === "looking" || (item.state === "idle" && item.kind === "movie")) return ["Find and download", "/api/look"];
  if (item.state === "unseen") return ["Tell Jellyfin", "/api/notice"];
  return [];
}

// You added something. He jumps, and on a small screen you go back to the top, because that's where he goes to work.
export function added() {
  if (innerWidth < 901 && downloads.hidden) scrollTo({ top: 0, behavior: isCalm.matches ? "auto" : "smooth" });
  rex.hop();
  return refresh();
}

// Look now, and then every 5 seconds while somebody can see the page. No answer to the last question yet? Then wait for that.
refresh();
setInterval(() => {
  if (!document.hidden && shown === asks) refresh();
}, 5000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
