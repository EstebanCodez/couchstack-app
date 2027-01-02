// The search box, the posters and their buttons.
import { ask, copy, loading, onPhone, say, showPoster } from "./ask.js";
import { added, rex } from "./asked.js";
import { pickSeasons } from "./seasons.js";

const box = document.querySelector("#box");
const count = document.querySelector("#count");
const message = document.querySelector("#message");
const results = document.querySelector("#results");
const more = document.querySelector("#more");
const firstLot = 10; // two lines of five

// Wait until you stop typing for a moment, then search.
let timer;
box.addEventListener("input", () => {
  clearTimeout(timer);
  timer = setTimeout(search, 400);
  rex.wonder(box.value !== "");
  scrollTo(0, 0); // the box is always in sight, and what it finds is at the top
});

// Enter searches right away, and again when the words are the same. Maybe you opened Radarr in the meantime.
box.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  clearTimeout(timer);
  search();
  scrollTo(0, 0);
});

// Back to your downloads: the x in the box, or Esc.
function clear() {
  clearTimeout(timer);
  box.value = "";
  search();
  rex.wonder(false);
  scrollTo(0, 0);
  if (!onPhone) box.focus(); // on a phone the keyboard would jump up
}
document.querySelector("#clear").addEventListener("click", clear);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !event.repeat && box.value && !document.querySelector("dialog[open]")) clear(); // that window closes with Esc too
});

let newest = 0;
let wake;
async function search() {
  const mine = ++newest; // answers can arrive in the wrong order. Only the newest one counts
  const words = box.value.trim();
  if (!words) return show([], "", "");
  loading(count, "Looking...");
  try {
    const { found, problems } = await ask(`/api/search?q=${encodeURIComponent(words)}`);
    if (mine !== newest) return;
    const nothing = found.length || problems.length ? "" : `Nothing called "${words}". Try fewer letters.`;
    show(found, found.length ? `${found.length} found` : "", [...problems, nothing].join(" ").trim());
  } catch (problem) {
    if (mine === newest) show([], "", problem.message);
  }
}

function show(found, number, text) {
  count.textContent = number;
  message.textContent = text;
  results.replaceChildren(...found.slice(0, firstLot).map(makeCard));
  document.querySelector("main").classList.toggle("hits", found.length > 0); // then your downloads make room for the posters
  // Were you about to press Add? Another movie can be under your mouse now. So these cards don't hear a click yet.
  results.style.pointerEvents = "none";
  clearTimeout(wake);
  wake = setTimeout(() => (results.style.pointerEvents = ""), 400);
  const rest = found.slice(firstLot);
  say(more, rest.length ? `Show ${rest.length} more` : "");
  more.onclick = () => {
    results.append(...rest.map(makeCard));
    const first = results.children[firstLot];
    first.tabIndex = -1;
    first.focus({ preventScroll: true }); // on the movie and not on its button, because there the space bar is a click
    more.hidden = true;
  };
}

function makeCard(item) {
  const card = copy("card");
  const button = card.querySelector("button");
  showPoster(item, card);
  card.querySelector("h3").textContent = item.title;
  card.querySelector(".facts").textContent = facts(item);

  if (item.added) {
    button.textContent = "Already added";
    button.disabled = true;
  } else if (item.kind === "show") {
    button.textContent = "Pick seasons";
    button.addEventListener("click", () => pickSeasons(item, button));
  } else {
    button.textContent = "Add";
    card.dataset.movie = item.number;
    button.addEventListener("click", () => add(item, button, card.querySelector(".problem")));
  }
  return card;
}

// "Movie, 1925" or "Show, 1959, 3 seasons"
function facts(item) {
  const parts = [item.kind === "show" ? "Show" : "Movie"];
  if (item.year) parts.push(item.year);
  if (item.seasons) parts.push(item.seasons === 1 ? "1 season" : `${item.seasons} seasons`);
  return parts.join(", ");
}

async function add(item, button, problemLine) {
  button.disabled = true; // right away, so a double click doesn't ask twice
  button.textContent = "Adding...";
  say(problemLine, "");
  try {
    await ask("/api/add", { kind: "movie", number: item.number }, 120);
    // Did you search again in the meantime? Then it has a new card, and that one says Add.
    for (const one of [button, ...results.querySelectorAll(`[data-movie="${item.number}"] button`)]) {
      one.textContent = "Added";
      one.disabled = true;
    }
    added();
  } catch (problem) {
    button.disabled = false;
    button.textContent = "Add";
    say(problemLine, problem.message);
    if (document.activeElement === document.body) button.focus({ preventScroll: true }); // a button that's off loses the keyboard
    if (!button.isConnected) message.textContent = `${item.title}: ${problem.message}`; // you searched on, so its card is gone
  }
}
