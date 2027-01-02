// The checkboxes on About. First the one under Updates. Only the installed app can update itself, so in your own browser it isn't there.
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
  if (document.activeElement === document.body) box.focus(); // a box that's off loses the keyboard
});

ask("/api/updates").then(draw).catch(() => {}); // Couchstack doesn't answer? Then there's nothing to choose

// The T. rex. Like light and dark, your choice goes in a cookie, and theme.js reads it.
const pet = document.querySelector("#pet input");
pet.checked = document.documentElement.dataset.rex !== "off";
pet.addEventListener("change", () => {
  const choice = (document.documentElement.dataset.rex = pet.checked ? "on" : "off");
  document.cookie = `rex=${choice}; Max-Age=31536000; Path=/; SameSite=Strict`; // a year
});
