// The window where you pick the seasons of a show.
import { ask, loading, say } from "./ask.js";
import { refresh, rex } from "./asked.js";

const picker = document.querySelector("#picker");
const title = picker.querySelector("h2");
const question = picker.querySelector("p");
const form = picker.querySelector("form");
const seasons = picker.querySelector("#seasons");
const problemLine = picker.querySelector(".problem");
const [addButton, cancel] = picker.querySelectorAll("button");
const message = document.querySelector("#message"); // the line under the search box
let show;

export async function pickSeasons(item, button) {
  show = { ...item, button }; // a copy. Open the same show twice, and it's still two different windows
  const mine = show;
  title.textContent = item.title;
  loading(seasons, "Loading...");
  say(problemLine, "");
  addButton.disabled = true;
  addButton.textContent = "Add";
  seasons.inert = false;
  askWhich(true);
  picker.showModal();
  try {
    const list = await ask(`/api/seasons?show=${item.number}`);
    if (show !== mine) return; // you closed this one and opened another
    const isAll = list.every((season) => season.asked);
    seasons.replaceChildren(...list.map((season) => makeLine(season, isAll)));
    if (!list.length) return say(problemLine, "No seasons are available yet. Try again later.");
    const first = seasons.querySelector("input:enabled");
    if (!first) return askWhich(false);
    addButton.disabled = false;
    first.focus(); // so you can go on with the keyboard
  } catch (problem) {
    if (show !== mine) return;
    seasons.replaceChildren();
    say(problemLine, problem.message);
  }
}

// Did you add them all? Then there's nothing to ask, and nothing to press.
function askWhich(isOpen) {
  question.textContent = isOpen ? "Which seasons do you want?" : "All seasons are already added.";
  addButton.hidden = !isOpen;
  cancel.textContent = isOpen ? "Cancel" : "Close";
}

function makeLine(season, isAll) {
  const label = document.createElement("label");
  const tick = document.createElement("input");
  tick.type = "checkbox";
  tick.value = season.number;
  tick.checked = season.asked;
  tick.disabled = season.asked; // it's on your list already
  label.append(tick, `Season ${season.number}${season.asked && !isAll ? ", already added" : ""}`); // all of them? Then the line at the top says it
  return label;
}

form.addEventListener("submit", async (event) => {
  if (event.submitter.value === "cancel") return; // the window closes by itself
  event.preventDefault(); // stay open until we know it worked
  const mine = show; // that can take a while. Maybe you close this window, and open another
  const isHere = () => picker.open && show === mine;
  const ticks = [...seasons.querySelectorAll("input:checked:not(:disabled)")];
  const left = seasons.querySelector("input:not(:checked)"); // is there a season you can still pick later?
  addButton.disabled = true;
  addButton.textContent = "Adding...";
  seasons.inert = true; // it's asking for these now. A box you check now wouldn't go along
  say(problemLine, "");
  try {
    await ask("/api/add", { kind: "show", number: mine.number, seasons: ticks.map((tick) => Number(tick.value)) });
    mine.button.textContent = left ? "Added. Pick more" : "Added"; // the list can be far below the posters
    if (isHere()) picker.close();
    mine.button.disabled = !left;
    rex.hop();
    refresh();
  } catch (problem) {
    if (!isHere()) return (message.textContent = `${mine.title}: ${problem.message}`);
    say(problemLine, problem.message);
    addButton.disabled = false;
    addButton.textContent = "Add";
    seasons.inert = false;
  }
});
