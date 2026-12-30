// Pick your VPN. Until you do, a new qBittorrent waits. With Proton VPN that happens by itself, and then this says what's left.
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
const more = document.querySelector("#more"); // what Proton VPN still needs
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
const protonWaits = { title: "Turn on Proton VPN", words: "Sign in, open Countries, then P2P, and connect to one of those. You need a paid plan, because the free one doesn't allow these downloads." };
const protonComes = { title: "Installing Proton VPN", words: "This can take a few minutes. After that, you sign in to it here." };
const itsOff = { title: "Your VPN is off", words: "Turn it back on, and your downloads continue. Did you switch to another VPN? Turn that one on, and it shows up here." };
const anotherOne = { title: "The VPN you picked is off", words: "Your downloads are waiting, but another VPN is on. If it's yours, click it." };
const speedOn = (port) => ({ title: "Port forwarding is on", words: `qBittorrent uses port ${port}. If it changes, Couchstack updates it.` });
const speedOff = { title: "Turn on port forwarding for more speed", words: "In Proton VPN, open Countries, then P2P, and connect to one of those. Then click Port forwarding on the right, switch it on, and click Apply." };
const killOn = { title: "The kill switch is on", words: "If the VPN drops, it cuts your internet." };
const killOff = { title: "Turn on the kill switch (recommended)", words: "In Proton VPN, click Kill switch on the right and pick Standard. If the VPN drops, it cuts your internet." };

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
    const { cards, light, picked, proton, isComing, next } = answer;
    if (next && !card) {
      list.inert = others.inert = false;
      return look(next); // it's clear which one is yours, so you don't have to click
    }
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
    else if (!cards.length && !isOn) light.note = isComing ? protonComes : proton ? protonWaits : light.paused ? waitsForOne : noneHere;
    else if (!mine) delete light.note; // the line below says what to do, so don't say it twice
    const isNone = !isOn && !cards.length;
    showNow(isOn, mine?.name ?? "Your VPN", light, isNone);
    showMore(answer.more);
    open.querySelector("button").classList.toggle("quiet", isOn);
    open.hidden = !(proton && (isNone || more.querySelector("li:not(.done, [hidden])")));
    if (isNone) loading(message, isComing ? "Installing..." : "Looking for your VPN...");
    else say(message, isOn || isAway ? "" : pickOne);
  } catch (problem) {
    say(message, problem.message);
    showNow(false); // now we can't tell. So don't leave "is on" there
    help.hidden = open.hidden = more.hidden = true; // that's about another problem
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

// With Proton VPN we can see two more things. You're safe without them. The port is for speed, and the kill switch is a second lock.
function showMore(found) {
  more.hidden = !found;
  const { port, killSwitch } = found ?? { port: 1, killSwitch: true }; // nothing to do in there
  const [first, second] = more.children;
  fill(first, port, port ? speedOn(port) : speedOff);
  fill(second, killSwitch, killSwitch ? killOn : killOff);
  second.hidden = killSwitch === null; // we can't tell. Then the line at the bottom says it
  if (found) extra.hidden = !second.hidden;
}

function fill(line, isDone, { title, words }) {
  line.classList.toggle("done", Boolean(isDone));
  say(line.querySelector("h3"), title);
  say(line.querySelector("p"), words);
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
