// Everything you have, as covers. Click one, and you see how big it is, watch it, or throw it away.
import { ask, onPhone, say, showPoster } from "./ask.js";
import "./menu.js";
import "./newer.js";

const covers = document.querySelector("#covers");
const message = document.querySelector("#message");
const notes = document.querySelector("#notes");
const sort = document.querySelector("#sort");
const box = document.querySelector("#one");
const part = (name) => box.querySelector(name);
let items = [];
let shown; // the one in the window
let news = ""; // how it went with the last one you removed
let drawn = "";
let asks = 0;
let isStale = false; // did something change while a window was open? Then the list waits until it's closed

const orders = {
  new: (a, b) => new Date(b.came) - new Date(a.came),
  big: (a, b) => b.bytes - a.bytes,
  title: (a, b) => a.title.localeCompare(b.title, "en", { numeric: true }), // numeric: Part 2 goes before Part 10
};

const nothing = "Nothing here yet. Find something under Search. Once it's downloaded, it's on this page.";

async function load() {
  const mine = ++asks;
  isStale = false;
  try {
    const answer = await ask("/api/library");
    if (mine !== asks) return; // this one started before you removed something
    if (box.open) return (isStale = true);
    const isSame = drawn === JSON.stringify(answer.items);
    if (!isSame) items = answer.items;
    notes.replaceChildren(...answer.notes.map(makeNote));
    const isEmpty = !items.length && !answer.notes.length;
    say(document.querySelector("#total"), items.length && `${items.length} ${items.length === 1 ? "title" : "titles"}, ${answer.size}`);
    sort.hidden = items.length < 2;
    message.textContent = news || (isEmpty ? (answer.knowsApps ? nothing : "Connect your apps first, under Apps.") : "");
    if (!isSame) draw(); // or else leave it, because the keyboard would lose its place
  } catch (problem) {
    if (mine !== asks) return;
    message.textContent = `${news} ${problem.message}`.trim();
  }
}

function draw() {
  drawn = JSON.stringify(items);
  const keyboard = covers.contains(document.activeElement) && document.activeElement.dataset.id;
  covers.replaceChildren(...[...items].sort(orders[sort.value]).map(makeCover));
  if (keyboard) covers.querySelector(`[data-id="${keyboard}"]`)?.focus({ preventScroll: true }); // the same one, if it's still there
}
sort.addEventListener("change", draw);

function makeNote(note) {
  const card = document.createElement("div");
  const title = document.createElement("h3");
  const words = document.createElement("p");
  card.className = "note";
  title.textContent = note.title;
  words.textContent = note.words;
  card.append(title, words);
  return card;
}

function makeCover(item) {
  const cover = document.querySelector("#cover").content.firstElementChild.cloneNode(true);
  const button = cover.querySelector("button");
  button.title = button.ariaLabel = nameOf(item);
  button.dataset.id = `${item.kind} ${item.number}`;
  button.dataset.title = item.title; // no poster? Then the box shows this
  showPoster(item, cover);
  button.addEventListener("click", () => open(item));
  return cover;
}

const nameOf = ({ title, year }) => (year ? `${title} (${year})` : title);

async function open(item) {
  shown = item;
  part("h2").textContent = nameOf(item);
  tellFacts(item);
  say(part("#more"), item.link === null ? "Jellyfin doesn't show it yet." : "");
  say(part(".problem"), "");
  part("a").hidden = !item.link;
  part("a").href = item.link ?? "";
  part("#swap").href = `copies.html?kind=${item.kind}&number=${item.number}`;
  part("#swap").hidden = onPhone;
  part("#remove").hidden = onPhone; // from the couch you can't throw anything away by accident
  askFirst(false);
  box.showModal();
  try {
    const { quality } = await ask(`/api/library/item?kind=${item.kind}&number=${item.number}`);
    if (shown !== item || part("#look").hidden) return; // you opened another one, or you pressed Remove already
    tellFacts(item, quality);
  } catch {} // then you see the size, and that's most of it
}

function tellFacts({ size, episodes }, quality) {
  part("#facts").textContent = [episodes && `${episodes} episode${episodes === 1 ? "" : "s"}`, quality, size].filter(Boolean).join(", ");
}

// The same window, with the question in it.
function askFirst(isAsking) {
  part("#look").hidden = isAsking;
  part("#sure").hidden = !isAsking;
  if (!isAsking) return;
  say(part("#more"), `Delete ${nameOf(shown)} and free up ${shown.size}? If you want to watch it later, you have to add it again.`);
  part("#no").focus(); // so an Enter too many deletes nothing
}

part("#remove").addEventListener("click", () => askFirst(true));
part("#no").addEventListener("click", () => box.close());
part(".close").addEventListener("click", () => box.close());
// Esc while it's busy? Then the window stays, or you never see how it went. A browser only lets a page say no to that twice,
// so a window that closes anyway opens again.
const isBusy = () => part("#yes").disabled;
box.addEventListener("cancel", (event) => isBusy() && event.preventDefault());
box.addEventListener("close", () => {
  if (isBusy()) box.showModal();
  else if (isStale) load();
});
part("#yes").addEventListener("click", async () => {
  const [yes, no, x] = [part("#yes"), part("#no"), part(".close")];
  yes.disabled = no.disabled = x.disabled = true;
  yes.textContent = "Deleting...";
  say(part(".problem"), "");
  try {
    news = (await ask("/api/remove", { kind: shown.kind, number: shown.number }, 180)).words;
  } catch (problem) {
    say(part(".problem"), problem.message);
    isStale = true; // some of it can be gone
  }
  yes.disabled = no.disabled = x.disabled = false;
  yes.textContent = "Delete";
  if (!part(".problem").hidden) return yes.focus();
  box.close();
  items = items.filter(({ kind, number }) => kind !== shown.kind || number !== shown.number); // you see it go right away. The rest of the list can take a while
  draw();
  message.textContent = news;
  message.focus(); // the cover you clicked is gone, so the keyboard waits here
  load();
});

load();
document.addEventListener("visibilitychange", () => {
  if (document.hidden) news = ""; // you've read that. Is a Delete done while you're away? Then you still see how it went
  else if (box.open) isStale = true;
  else load();
});
