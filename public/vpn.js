// Pick your VPN. Until you do, a new qBittorrent waits.
import { ask, say } from "./ask.js";
import "./newer.js";

const list = document.querySelector("#cards");
const notes = document.querySelector("#notes");
const message = document.querySelector("#message");
const lamp = document.querySelector(".lights li");
const noteLine = document.querySelector(".note");
const next = document.querySelector("#next");

const pickOne = "Click the one that's yours. Not sure? Turn your VPN off and look again. The one that's gone is yours.";
const noneHere = "I don't see a VPN on this PC. Do you have one? Turn it on in its own program, then press Look again. Don't have one? Then you can leave this page. Downloads work without it.";
const waitsForOne =
  "I don't see a VPN on this PC, and your downloads wait for one. Turn it on in its own program, then press Look again. " +
  "Don't have one yet? It's a service that you sign up for. Not every free one lets qBittorrent download, so check that first.";

// Asks which ones there are. With one that you click, it ties qBittorrent to that one first.
async function look(card) {
  if (list.inert) return; // it's still busy with the last one
  list.inert = true;
  say(message, "One moment...");
  if (card) notes.focus(); // your button is about to go. So the keyboard waits on the line that says how it went
  try {
    const { cards, light, picked } = await ask("/api/vpn", card && { card });
    const isOn = light.state === "on";
    list.replaceChildren(...cards.map((one) => makeButton(one, picked, isOn)));
    say(message, isOn ? "" : cards.length ? pickOne : light.paused ? waitsForOne : noneHere);
    if (!cards.some((one) => one.value === picked)) delete light.note; // the line above says what to do, so don't say it twice
    showLight(light.paused && !card ? {} : light); // everything waits until you pick one? Then a red light is no news
  } catch (problem) {
    say(message, problem.message);
    showLight({}); // now we can't tell. So don't leave "VPN on" there
  }
  list.inert = false;
}

function showLight({ name, state = "", note }) {
  lamp.className = state;
  say(lamp, name);
  say(noteLine, note && `${note.title}. ${note.words}`);
  next.hidden = state !== "on";
}

// Is this the one you picked? Then it says so. And is that one on? Then the mint button is your next step.
function makeButton({ name, value }, picked, isOn) {
  const button = document.createElement("button");
  button.textContent = value === picked ? `${name}, picked` : name;
  button.className = isOn ? "quiet" : "";
  button.addEventListener("click", () => look(value));
  return button;
}

document.querySelector("#again").addEventListener("click", () => look());
look();
