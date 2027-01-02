// Pick your VPN. Until you do, a new qBittorrent waits. With Proton VPN that happens by itself, and then this says what's left.
import { ask, loading, say } from "./ask.js";
import "./newer.js";

const list = document.querySelector("#cards");
const notes = document.querySelector("#notes");
const message = document.querySelector("#message");
const got = document.querySelector("#got"); // is Proton VPN on this PC already?
const now = document.querySelector("#now");
const others = document.querySelector("#others");
const help = document.querySelector("#help");
const signUp = document.querySelector("#signup"); // for who doesn't have one yet
const open = document.querySelector("#open"); // and for who has Proton VPN, when it isn't on
const more = document.querySelector("#more"); // what Proton VPN still needs
const extra = document.querySelector("#extra"); // about the kill switch. You only need that once your VPN is on
const back = document.querySelector("#back");
const isFirst = document.querySelector("nav").matches(".first"); // your first time? Then this is the only way on
back.hidden = !isFirst && !sessionStorage.left; // you came from "Set it all up", and it isn't all done
if (isFirst) back.textContent = "Back";
let last = ""; // what it said the last time
let shown = ""; // the buttons that are on the page
let wasComing = false; // did you see Proton VPN being installed?
let isOpened = false; // did you open Proton VPN? Then you go on in there

const pickOne = "Click your VPN. If you're not sure which one it is, turn your VPN off. The one that disappears is yours.";
const noneHere = { title: "No VPN found", words: "Turn yours on, and it shows up here. Downloads work without one, but then other people can see your home's internet address." };
const waitsForOne = { title: "No VPN found", words: "You need one to download. Turn yours on, and it shows up here." };
const protonWaits = { title: "Turn on Proton VPN", words: "Sign in and open Countries, then P2P. Connect to one of those. You need a paid plan, because the free one doesn't allow these downloads." };
const protonLater = { title: "Turn on Proton VPN", words: "You can do this as soon as it's installed." };
const protonFailed = { title: "Proton VPN didn't install", words: "Get it from its own website. When it's on, it shows up here." };
const opened = "Continue in Proton VPN. This page shows when it's on.";
const itsOff = { title: "Your VPN is off", words: "Turn it back on, and your downloads continue. If you switched VPNs, turn on the new one." };
const anotherOne = { title: "The VPN you picked is off", words: "Turn it back on, and your downloads continue. If it's on already, click it below. Only click another VPN if you want your downloads to go through that one." };
const serverGood = { title: "You're on a P2P server", words: "It allows downloads." };
const serverBad = { title: "Switch to a P2P server", words: "The one you're on can block downloads. In Proton VPN, open Countries, then P2P, and connect to one of those. You need a paid plan for that." };
const speedOn = { title: "Port forwarding is on", words: "Couchstack keeps qBittorrent on the right port." };
const speedOff = { title: "Turn on port forwarding for more speed (optional)", words: "In Proton VPN, click Port forwarding on the right, switch it on, and click Apply." };
const onlyThere = "It only works on a server from Countries, then P2P.";
const killOn = { title: "The kill switch is on", words: "It cuts your internet if the VPN drops." };
const killOff = { title: "Turn on the kill switch (recommended)", words: "In Proton VPN, click Kill switch on the right and pick Standard. It cuts your internet if the VPN drops." };

const staysAway = { title: "Let Proton VPN start with your PC", words: "In Proton VPN, open Settings, then General, then Auto startup. Switch on Auto-launch and Auto-connect. Then your downloads go on by themselves after a restart." };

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
    const { cards, light, picked, proton, isComing, isWaiting, hasFailed, next } = answer;
    if (next && !card) {
      list.inert = others.inert = false;
      return look(next); // it's clear which one is yours, so you don't have to click
    }
    const isOn = light.state === "on";
    const isGood = isOn && answer.more?.p2p !== false; // on, and on a server that allows downloads
    const mine = cards.find((one) => one.value === picked);
    const isAway = light.paused && picked !== "not-picked-yet"; // you picked one, and it's off now
    const rest = cards.filter((one) => !isOn || one !== mine); // yours works? Then the others can go behind a click
    const isHere = document.activeElement === back; // somebody got there with the Tab key, and it's about to move
    others.hidden = !isOn || !rest.length;
    if (shown !== JSON.stringify([isOn, rest])) { // or else leave them, because you can be on one of them
      shown = JSON.stringify([isOn, rest]);
      list.replaceChildren(...(isOn ? [] : rest).map(makeButton));
      others.querySelector(".buttons").replaceChildren(...(isOn ? rest : []).map(makeButton));
      others.open = false;
    }
    const isNone = !isOn && !cards.length;
    if (isAway) light.note = rest.length ? anotherOne : itsOff;
    else if (isNone) light.note = isComing ? protonLater : proton ? protonWaits : hasFailed ? protonFailed : light.paused ? waitsForOne : noneHere;
    else if (!mine) delete light.note; // the line below says what to do, so don't say it twice
    wasComing ||= isComing;
    // Proton VPN is on its way, or it's what you need. Did you see that row? Then it stays when your VPN goes on.
    showInstall(isComing || (proton && (isOn ? !got.hidden : wasComing || (isNone && !isAway))), isComing);
    showNow(isOn, answer.more ? "Proton VPN" : mine?.name ?? "Your VPN", light, isNone);
    help.hidden = isOn || isComing;
    showMore(answer.more);
    open.querySelector("button").classList.toggle("quiet", isGood);
    const needsProton = !isOn && (isAway || mine ? isWaiting : isNone || wasComing); // the one you picked is off? Then only when that's Proton VPN
    open.hidden = !(proton && (needsProton || more.querySelector("li:not(.done, [hidden])")));
    for (const button of list.querySelectorAll("button")) button.classList.toggle("quiet", needsProton && proton); // the bright one is what you need
    placeBack(isGood);
    if (isHere) back.focus({ preventScroll: true });
    // Words that go softer and brighter mean: this page is busy. So they're only here while it looks for a VPN.
    isOpened &&= isNone;
    if (isNone && !isComing && !proton && !hasFailed) loading(message, "Looking for your VPN...");
    else say(message, isOpened ? opened : isNone || isOn || isAway || needsProton ? "" : pickOne);
  } catch (problem) {
    if (isQuiet && (last === problem.message || list.inert)) return;
    const [headline, ...rest] = problem.message.split(/(?<=\.) /); // the first sentence is the title
    say(message, "");
    got.hidden = true; // that's about another problem, like the others below
    showNow(false, "", { note: { title: headline.replace(/\.$/, ""), words: rest.join(" ") } });
    help.hidden ||= !help.open; // its first step is to close qBittorrent, and you still need the rest
    open.hidden = more.hidden = true;
    placeBack(false);
    if (!card) last = problem.message;
  }
  if (!isQuiet) list.inert = others.inert = false;
}

// The first row: a ring that turns while it's installing, and then a checkmark. So you can see that something happened.
function showInstall(isShown, isComing) {
  got.hidden = !isShown;
  got.className = isComing ? "coming" : "done";
  if (isComing) loading(got.querySelector("h3"), "Installing Proton VPN");
  else say(got.querySelector("h3"), "Proton VPN installed");
  say(got.querySelector("p"), isComing ? "This can take a few minutes. Couchstack tells you when it's done." : "");
}

// The one thing you want to know: is it on, or what's wrong?
function showNow(isOn, name, light, isNone) {
  const note = isOn ? { title: `${name} is on`, words: "Your downloads only go through this VPN. When it's off, they wait." } : light?.note;
  now.className = isOn ? "good" : !got.hidden ? "next" : isNone ? "looking" : "note";
  now.hidden = !note;
  say(now.querySelector("h3"), note?.title);
  say(now.querySelector("p"), note?.words);
  signUp.hidden = ![waitsForOne, noneHere, protonFailed].includes(note);
  extra.hidden = !isOn;
}

// The way back stands next to the other buttons. Is your VPN fine? Then it's what you do next, so it's bright and in front.
function placeBack(isGood) {
  const row = [open, signUp].find((one) => !one.hidden)?.querySelector("button, a:not(#back)").parentElement ?? list;
  if (isGood) row.prepend(back);
  else row.append(back);
  if (isFirst) back.textContent = isGood ? "Continue" : "Back"; // the other times it says "See what's left"
  back.classList.toggle("quiet", !isGood);
}

// With Proton VPN we can see three more things. You're safe without them. The right server lets your downloads in, the port is for
// speed, and the kill switch is a second lock.
function showMore(found) {
  more.hidden = !found;
  const { p2p, port, killSwitch, comesBack } = found ?? { p2p: true, port: 1, killSwitch: true }; // nothing to do in there
  const [first, second, third, fourth] = more.children;
  fill(first, p2p, p2p ? serverGood : serverBad);
  first.hidden = typeof p2p !== "boolean"; // we can't tell. Then the line about the port says which servers are good
  fill(second, port, port ? speedOn : speedOff);
  second.hidden = p2p === false; // it can't work on that server, so first things first
  if (!port && first.hidden) second.querySelector("p").append(` ${onlyThere}`);
  fill(third, killSwitch, killSwitch ? killOn : killOff);
  third.hidden = killSwitch === null; // we can't tell this one either. Then the line at the bottom says it
  if (found) extra.hidden = !third.hidden;
  fill(fourth, false, staysAway);
  fourth.hidden = comesBack !== false; // it does already? Then there's nothing to say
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
    if (now.matches(".good")) return say(message, ""); // it's on, and you're in there for the port or the kill switch
    isOpened = true;
    say(message, opened);
  } catch (problem) {
    say(message, problem.message);
  }
});

look();

const lookQuietly = () => document.hidden || look(undefined, true);
setInterval(lookQuietly, 5000);
document.addEventListener("visibilitychange", lookQuietly);
