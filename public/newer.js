// Is there a newer version? Then this puts a button at the top. In your own browser it's a link.
import { ask, onPhone, say } from "./ask.js";

const link = document.querySelector("#newer");
const button = document.querySelector("#update");

let isGoing = false; // it's getting the newer one, or it's closing right now

async function look(click) {
  const answer = await (click ? ask("/api/update", {}) : ask("/api/newer")).catch((error) => ({ error }));
  if (answer.error) { // what's there stays there, and you hear why your click did nothing
    if (click) say(button, answer.error.message);
    if (isGoing) setTimeout(look, 1000);
    return;
  }
  const { version, link: place, canInstall, step, percent, problem, hasFailed } = answer;
  link.href = place ?? "";
  if (!canInstall) say(link, version && `Version ${version} is out`);
  else say(link, hasFailed && "Download it yourself");

  const words = { getting: `Downloading update (${percent}%)`, opening: "Restarting..." };
  say(button, canInstall && (words[step] ?? (problem ? `${problem}. Try again${hasFailed ? "" : " later"}` : "New update available")));
  isGoing = Boolean(step);
  if (isGoing) setTimeout(look, 1000);
}

// Look now, and then every hour. This app can stay open for weeks. On a phone there's nothing to install.
if (!onPhone) {
  look();
  setInterval(look, 60 * 60 * 1000);
  button.addEventListener("click", () => look(true));
}
