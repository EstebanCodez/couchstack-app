// Is there a newer version? Then this puts a button at the top. In your own browser it's a link.
import { ask, onPhone, say } from "./ask.js";

const link = document.querySelector("#newer");
const button = document.querySelector("#update");

async function look(click) {
  const { version, link: place, canInstall, step, percent, problem } =
    await (click ? ask("/api/update", {}) : ask("/api/newer")).catch(() => ({}));
  link.href = place ?? "";
  if (!canInstall) say(link, version && `Version ${version} is out`);
  else say(link, problem && "Download it yourself");

  const words = { getting: `Downloading update (${percent}%)`, opening: "Restarting..." };
  say(button, canInstall && (words[step] ?? (problem ? `${problem}. Try again` : "New update available")));
  if (step) setTimeout(look, 1000);
}

// Look now, and then every hour. This app can stay open for weeks. On a phone there's nothing to install.
if (!onPhone) {
  look();
  setInterval(look, 60 * 60 * 1000);
  button.addEventListener("click", () => look(true));
}
