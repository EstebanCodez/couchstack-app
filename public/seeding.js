// The window behind the button Seeding: what you share, when it stops, and going slow while somebody's watching.
import { ask, onPhone, say } from "./ask.js";

const box = document.querySelector("#share");
const button = document.querySelector("#seeding");
const part = (name) => box.querySelector(name);
let known; // the last answer. Nothing yet? Then the window is still empty
let asks = 0;

button.hidden = onPhone;
button.addEventListener("click", () => {
  known = null;
  part("#choices").hidden = true;
  part("#now").textContent = "One moment...";
  box.showModal();
  load();
});
part(".close").addEventListener("click", () => box.close());

// Without anything behind it, it only looks. With { stop } or { goSlow } it changes that first.
async function load(wanted) {
  const mine = ++asks;
  say(part(".problem"), "");
  try {
    const answer = await ask("/api/seeding", wanted);
    if (mine !== asks) return; // you clicked something else since, and that answer is newer
    known = answer;
    if (wanted?.goSlow === undefined) part("#stop").value = known.stop; // did you only click the box? Then leave what you're picking
  } catch (problem) {
    if (mine !== asks) return;
    if (!known) part("#now").textContent = "";
    say(part(".problem"), problem.message);
  }
  if (known) show(known); // after a problem too, because what you clicked didn't happen
}
part("#slow").addEventListener("change", ({ target }) => load({ goSlow: target.checked }));

// With the arrow keys you pass every choice on the way to yours. So it only counts when you press Save.
part("#stop").addEventListener("change", showSave);
part("#save").addEventListener("click", async () => {
  part("#save").disabled = true;
  await load({ stop: part("#stop").value });
  part("#stop").focus(); // a button that's off can't keep it
});
function showSave() {
  const isSame = part("#stop").value === known.stop;
  part("#save").disabled = isSame;
  part("#save").textContent = isSame ? "Saved" : "Save";
}

function show({ stop, goSlow, isSlow, knowsJellyfin, speed, ownRules, list }) {
  const many = `${list.length} download${list.length === 1 ? "" : "s"}`;
  part("#now").textContent = !list.length ? "Nothing is seeding right now."
    : `Right now you share ${many}, at ${speed} a second.${isSlow ? " That's slow, because somebody's watching." : ""}`;
  part("#own-rules").hidden = !ownRules;
  part("#own-rules").textContent = `${ownRules} of your downloads also ${ownRules === 1 ? "has its" : "have their"} own rule from Radarr, Sonarr or you. Whichever comes first stops the seeding.`;
  part("[value=own]").hidden = stop !== "own"; // you can't pick this one here, only keep it
  part("#slow").checked = goSlow;
  part(".tick").hidden = !knowsJellyfin;
  part("#who").hidden = !list.length;
  part("#who summary").textContent = `See what you share (${list.length})`;
  part("#who ul").replaceChildren(...list.map(makeRow));
  part("#choices").hidden = false;
  showSave();
}

function makeRow({ title, gave }) {
  const row = document.createElement("li");
  const words = [title, gave ? `${gave} given back` : "nothing given back yet"];
  row.append(...words.map((text) => Object.assign(document.createElement("span"), { textContent: text })));
  return row;
}
