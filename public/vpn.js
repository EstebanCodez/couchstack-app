// Pick your VPN. Until you do, a new qBittorrent waits.
import { ask, say } from "./ask.js";
import "./newer.js";

const list = document.querySelector("#cards");
const notes = document.querySelector("#notes");
const message = document.querySelector("#message");
const now = document.querySelector("#now");
const others = document.querySelector("#others");
const help = document.querySelector("#help");
let last = ""; // what it said the last time

const pickOne = "Click the one that's yours. Not sure? Turn your VPN off and look again. The one that's gone is yours.";
const noneHere = "I don't see a VPN on this PC. Do you have one? Turn it on in its own program, then press Look again. Don't have one? It's a service that you sign up for. Downloads work without it, but then strangers can see your home's internet address.";
const waitsForOne =
  "I don't see a VPN on this PC, and your downloads wait for one. Turn it on in its own program, then press Look again. " +
  "Don't have one yet? It's a service that you sign up for. Not every free one lets qBittorrent download, so check that first.";

const itsOff = {
  title: "Your VPN is off",
  words: "Your downloads wait until it's back. Turn it on in its own program, then press Look again. Did you switch to another one? Turn that one on, look again, and pick it.",
};
const anotherOne = { title: "The VPN you picked is off", words: "So your downloads wait. But there's another one that's on. Is that yours? Then click it." };

// Asks which ones there are. With one that you click, it ties qBittorrent to that one first.
// A quiet look happens by itself every five seconds. You only notice it when something changed.
async function look(card, isQuiet) {
  if (list.inert) return; // it's still busy with the last one
  if (!isQuiet) {
    list.inert = others.inert = true;
    say(message, "One moment...");
  }
  if (card) notes.focus(); // your button is about to go. So the keyboard waits on the line that says how it went
  try {
    const answer = await ask("/api/vpn", card && { card });
    const isSame = last === JSON.stringify(answer);
    if (isQuiet && (isSame || list.inert)) return; // nothing new, or you clicked something in the meantime
    last = JSON.stringify(answer);
    const { cards, light, picked } = answer;
    const isOn = light.state === "on";
    const mine = cards.find((one) => one.value === picked);
    const isAway = light.paused && picked !== "not-picked-yet"; // you picked one, and it's off now
    const rest = cards.filter((one) => !isOn || one !== mine); // yours works? Then the others can go behind a click
    list.replaceChildren(...(isOn ? [] : rest).map(makeButton));
    others.querySelector(".buttons").replaceChildren(...(isOn ? rest : []).map(makeButton));
    others.hidden = !isOn || !rest.length;
    others.open = false;
    say(message, isOn || isAway ? "" : cards.length ? pickOne : light.paused ? waitsForOne : noneHere);
    if (isAway) light.note = rest.length ? anotherOne : itsOff;
    else if (!mine) delete light.note; // the line above says what to do, so don't say it twice
    showNow(isOn, mine?.name ?? "Your VPN", light);
  } catch (problem) {
    say(message, problem.message);
    showNow(false); // now we can't tell. So don't leave "is on" there
    help.hidden = true; // that's about another problem
    if (!card) last = "";
  }
  if (!isQuiet) list.inert = others.inert = false;
}

// The one thing you want to know: is it on, or what's wrong?
function showNow(isOn, name, light) {
  const note = isOn ? { title: `${name} is on`, words: "Your downloads only go through this one. When it's off, they wait." } : light?.note;
  now.className = isOn ? "good" : "note";
  now.hidden = !note;
  say(now.querySelector("h3"), note?.title);
  say(now.querySelector("p"), note?.words);
  help.hidden = isOn;
}

function makeButton({ name, value }) {
  const button = document.createElement("button");
  button.textContent = `Use ${name}`;
  button.addEventListener("click", () => look(value));
  return button;
}

document.querySelector("#again").addEventListener("click", () => look());
look();

const lookQuietly = () => document.hidden || look(undefined, true);
setInterval(lookQuietly, 5000);
document.addEventListener("visibilitychange", lookQuietly);
