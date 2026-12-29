// The checkbox under Updates. Only the installed app can update itself, so in your own browser it isn't there.
import { ask, say } from "./ask.js";

const part = document.querySelector("#updates");
const box = part.querySelector("input");
const problem = part.querySelector(".problem");

function draw({ canInstall, isOn }) {
  part.hidden = !canInstall;
  box.checked = isOn;
}

box.addEventListener("change", async () => {
  say(problem, "");
  box.disabled = true;
  try {
    draw(await ask("/api/updates", { isOn: box.checked }));
  } catch (error) {
    box.checked = !box.checked; // it wasn't saved, so don't say it was
    say(problem, error.message);
  }
  box.disabled = false;
  box.focus(); // a box that's off loses the keyboard
});

ask("/api/updates").then(draw).catch(() => {}); // Couchstack doesn't answer? Then there's nothing to choose
