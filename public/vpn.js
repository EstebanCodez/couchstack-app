// Pick your VPN. Until you do, a new qBittorrent waits.
import { ask, loading, say } from "./ask.js";
import "./newer.js";

const list = document.querySelector("#cards");
const notes = document.querySelector("#notes");
const message = document.querySelector("#message");
const now = document.querySelector("#now");
const others = document.querySelector("#others");
const help = document.querySelector("#help");
const signUp = document.querySelector("#signup"); // for who doesn't have one yet
const open = document.querySelector("#open"); // and for who has Proton VPN, when it isn't on
const extra = document.querySelector("#extra"); // about the kill switch. You only need that once your VPN is on
const back = document.querySelector("#back");
const isFirst = document.querySelector("nav").matches(".first"); // your first time? Then this is the only way on
back.hidden = !isFirst && !sessionStorage.left; // you came from "Set it all up for me", and it isn't all done
if (isFirst) {
  back.querySelector("span").hidden = true;
  back.querySelector("a").textContent = "Back";
  list.after(back); // right below what it found
}
let last = ""; // what it said the last time

const pickOne = "Click yours. If you're not sure, turn your VPN off. The one that disappears is yours.";
const noneHere = { title: "No VPN found", words: "Turn yours on, and it shows up here. Downloads work without one, but then other people can see your home's internet address." };
const waitsForOne = { title: "No VPN found", words: "You need one to download with qBittorrent. It keeps your home's internet address private. Turn yours on, and it shows up here." };
const protonWaits = { title: "Turn on Proton VPN", words: "Sign in and click Connect. Then it shows up here. The free plan doesn't allow these downloads, so you need a paid one." };
const itsOff = { title: "Your VPN is off", words: "Turn it back on, and your downloads continue. Did you switch to another VPN? Turn that one on, and it shows up here." };
const anotherOne = { title: "The VPN you picked is off", words: "Your downloads are waiting, but another VPN is on. If it's yours, click it." };

// Asks which ones there are. With one that you click, it ties qBittorrent to that one first.
// A quiet look happens by itself every five seconds. So there's no button for it, and you only notice when something changed.
async function look(card, isQuiet) {
  if (list.inert) return; // it's still busy with the last one
  if (!isQuiet) {
    list.inert = others.inert = true;
    loading(message, "Loading...");
  }
  if (card) notes.focus(); // your button is about to go. So the keyboard waits on the line that says how it went
  try {
    const answer = await ask("/api/vpn", card && { card });
    const isSame = last === JSON.stringify(answer);
    if (isQuiet && (isSame || list.inert)) return; // nothing new, or you clicked something in the meantime
    last = JSON.stringify(answer);
    const { cards, light, picked, proton } = answer;
    const isOn = light.state === "on";
    if (isFirst) back.querySelector("a").textContent = isOn ? "Continue" : "Back"; // the other times it says "See what's left"
    back.querySelector("a").classList.toggle("quiet", !(isFirst && isOn));
    const mine = cards.find((one) => one.value === picked);
    const isAway = light.paused && picked !== "not-picked-yet"; // you picked one, and it's off now
    const rest = cards.filter((one) => !isOn || one !== mine); // yours works? Then the others can go behind a click
    list.replaceChildren(...(isOn ? [] : rest).map(makeButton));
    others.querySelector(".buttons").replaceChildren(...(isOn ? rest : []).map(makeButton));
    others.hidden = !isOn || !rest.length;
    others.open = false;
    if (isAway) light.note = rest.length ? anotherOne : itsOff;
    else if (!cards.length && !isOn) light.note = proton ? protonWaits : light.paused ? waitsForOne : noneHere;
    else if (!mine) delete light.note; // the line below says what to do, so don't say it twice
    const isNone = !isOn && !cards.length;
    showNow(isOn, mine?.name ?? "Your VPN", light, isNone);
    open.hidden = !(isNone && proton);
    if (isNone) loading(message, "Looking for your VPN...");
    else say(message, isOn || isAway ? "" : pickOne);
  } catch (problem) {
    say(message, problem.message);
    showNow(false); // now we can't tell. So don't leave "is on" there
    help.hidden = open.hidden = true; // that's about another problem
    if (!card) last = "";
  }
  if (!isQuiet) list.inert = others.inert = false;
}

// The one thing you want to know: is it on, or what's wrong?
function showNow(isOn, name, light, isNone) {
  const note = isOn ? { title: `${name} is on`, words: "Your downloads only go through this VPN. When it's off, they wait." } : light?.note;
  now.className = isOn ? "good" : isNone ? "looking" : "note";
  now.hidden = !note;
  say(now.querySelector("h3"), note?.title);
  say(now.querySelector("p"), note?.words);
  help.hidden = isOn;
  signUp.hidden = note !== waitsForOne && note !== noneHere;
  extra.hidden = !isOn;
}

function makeButton({ name, value }) {
  const button = document.createElement("button");
  button.textContent = `Use ${name}`;
  button.addEventListener("click", () => look(value));
  return button;
}

open.querySelector("button").addEventListener("click", async () => {
  try {
    await ask("/api/proton", {});
  } catch (problem) {
    say(message, problem.message);
  }
});

look();

const lookQuietly = () => document.hidden || look(undefined, true);
setInterval(lookQuietly, 5000);
document.addEventListener("visibilitychange", lookQuietly);
