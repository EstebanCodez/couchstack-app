// The phone's side of "Add a phone".
import { ask } from "./ask.js";

const title = document.querySelector("h2");
const about = document.querySelector("main .soft");
const button = document.querySelector("#pair");
const message = document.querySelector("#message");

// The code is behind the # in the link. A browser never sends that part anywhere, so it stays here until you tap.
const code = new URLSearchParams(location.hash.slice(1)).get("code");

button.addEventListener("click", async () => {
  button.disabled = true;
  try {
    await ask("/api/pair", { code });
    wait();
  } catch (problem) {
    refuse(problem);
  }
});

// Ask every two seconds if they clicked it already.
async function wait() {
  button.disabled = true;
  try {
    const { allowed } = await ask("/api/pair");
    if (allowed) return location.replace("/");
    title.textContent = "Waiting for your PC";
    about.hidden = button.hidden = true; // now it's up to the PC
    const words = "Now click Yes on your PC.";
    if (message.textContent !== words) message.textContent = words; // write it once, so it's read out loud once
    setTimeout(wait, 2000);
  } catch (problem) {
    refuse(problem);
    if (problem.cause === "lost") setTimeout(wait, 2000);
  }
}

// Did your PC say no? Then that code is over, and pressing again never helps. But when the phone fell asleep, or its Wi-Fi
// did, it can still work.
function refuse(problem) {
  if (message.textContent !== problem.message) message.textContent = problem.message; // it can come every two seconds. Read it out loud once
  button.disabled = false;
  if (problem.cause === "lost") return;
  title.textContent = "This phone isn't paired";
  about.hidden = button.hidden = true;
}

// Did this page load again after you tapped? Then go on waiting. A new phone gets a no here, and has to tap.
ask("/api/pair").then(wait, () => (button.disabled = false)); // Firefox remembers that it was off

// The next link in this same tab? A browser doesn't load the page again when only the part behind the # is new.
addEventListener("hashchange", () => location.reload());
