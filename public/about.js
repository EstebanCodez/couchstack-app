// The checkboxes on About. Only the installed app can update itself and start with Windows. So in your own browser those two aren't there.
import { ask, say } from "./ask.js";

makeBox("#updates", "/api/updates");
makeBox("#startup", "/api/startup");

// A checkbox that Couchstack keeps for you. address tells if you can choose, and if it's on now.
function makeBox(name, address) {
  const part = document.querySelector(name);
  const box = part.querySelector("input");
  const problem = part.querySelector(".problem");

  function draw({ canChoose, isOn }) {
    part.hidden = !canChoose;
    box.checked = isOn;
  }

  box.addEventListener("change", async () => {
    say(problem, "");
    box.disabled = true;
    try {
      draw(await ask(address, { isOn: box.checked }));
    } catch (error) {
      box.checked = !box.checked; // it wasn't saved, so don't say it was
      say(problem, error.message);
    }
    box.disabled = false;
    if (document.activeElement === document.body) box.focus(); // a box that's off loses the keyboard
  });

  ask(address).then(draw).catch(() => {}); // Couchstack doesn't answer? Then there's nothing to choose
}

// The T. rex. Like light and dark, your choice goes in a cookie, and theme.js reads it.
const pet = document.querySelector("#pet input");
pet.checked = document.documentElement.dataset.rex !== "off";
pet.addEventListener("change", () => {
  const choice = (document.documentElement.dataset.rex = pet.checked ? "on" : "off");
  document.cookie = `rex=${choice}; Max-Age=31536000; Path=/; SameSite=Strict`; // a year
});
