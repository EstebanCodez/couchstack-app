// The lights, the red notes and the list of what you asked for.
import { ask, copy, onPhone, say, showPoster } from "./ask.js";

const lights = document.querySelector("#lights");
const notes = document.querySelector("#notes");
const asked = document.querySelector("#asked");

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
  if (!status.asked) return; // no answer, so leave the old list there
  // Is a mouse button down on it? Then wait for the next round. A click on a row that's gone isn't a click.
  if (!asked.matches(":active") && isNew("asked", status.asked)) drawList(status.asked);
  const cantTell = status.notes.some(({ title }) => /Radarr|Sonarr/.test(title)); // then an empty list can mean anything
  const nothing = document.querySelector("#nothing");
  nothing.hidden = status.asked.length > 0 || cantTell;
  if (!status.lights.length) nothing.textContent = "Connect your apps first, under Apps."; // no app, so nothing to find movies with
  say(document.querySelector("#rest"), status.more ? `And ${status.more} more, in Radarr and Sonarr.` : "");
}

// Only a row with something new in it gets made again. Was the keyboard on that one? Then put it back: on the same button,
// or else on that row.
function drawList(items) {
  const old = document.activeElement;
  const id = old.closest("#asked li")?.id;
  items.forEach((item, i) => {
    const row = asked.children[i];
    const changed = isNew(`row ${i}`, item);
    if (!row) asked.append(makeRow(item));
    else if (changed) row.replaceWith(makeRow(item));
  });
  while (asked.children.length > items.length) asked.lastElementChild.remove();
  if (old.isConnected) return; // it's still there
  const row = document.getElementById(id);
  const same = row?.querySelector(`${old.localName}${old.className && `.${old.className}`}:not([hidden])`) ?? row;
  same?.focus({ preventScroll: true });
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

  if (item.percent !== undefined) {
    const bar = row.querySelector("progress");
    bar.value = item.percent;
    bar.hidden = false;
  }
  if (item.link) {
    const link = row.querySelector("a.button");
    link.href = item.link;
    link.hidden = false;
  }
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
      if (item.state === "unseen") tell(words, "Jellyfin is looking now. With a lot of movies, that takes a few minutes.");
      await refresh();
    } catch (problem) {
      const here = document.getElementById(row.id) ?? row; // maybe this row got made again while you waited
      tell(here.querySelector(".words p"), problem.message);
    }
    button.disabled = false; // nothing new to draw? Then this row stays, and you can press again
  });
  return row;
}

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

// Look now, and then every 5 seconds while somebody can see the page. No answer to the last question yet? Then wait for that.
refresh();
setInterval(() => {
  if (!document.hidden && shown === asks) refresh();
}, 5000);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refresh();
});
