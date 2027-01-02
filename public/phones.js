// Your PC's side of "Add a phone", and the list of phones you said yes to.
import { ask, copy } from "./ask.js";
import "./newer.js";

const list = document.querySelector("#phones");
const add = document.querySelector("#add");
const message = document.querySelector("#message");
const scan = document.querySelector("#scan");
const codes = scan.querySelector(".codes");
const open = document.querySelector("#open");
const reopen = document.querySelector("#reopen");
const allow = document.querySelector("#allow");
const away = document.querySelector("#away");

add.addEventListener("click", async () => {
  add.disabled = true;
  message.textContent = "";
  try {
    codes.replaceChildren(...(await ask("/api/phones/add", {})).map(makeCode));
    reopen.hidden = true;
    scan.hidden = false;
    scan.querySelector("h2").focus(); // so somebody who can't see the page hears that there's something new
    codes.scrollIntoView({ block: "nearest" }); // in a low window, half a code can't be scanned
    look();
  } catch (problem) {
    message.textContent = problem.message;
  }
  add.disabled = false;
});

// For a phone that's paired already, and that you closed the page on.
open.addEventListener("click", async () => {
  message.textContent = "";
  try {
    reopen.querySelector(".codes").replaceChildren(...(await ask("/api/phones/open", {})).map(makeCode));
    scan.hidden = true;
    add.classList.remove("quiet");
    reopen.hidden = false;
    reopen.querySelector("h2").focus();
    reopen.querySelector(".codes").scrollIntoView({ block: "nearest" });
  } catch (problem) {
    message.textContent = problem.message;
  }
});

// Draws the list. While there's a code on the screen, it also looks every two seconds if a phone used it.
let timer, last;
async function look() {
  clearTimeout(timer);
  const now = await ask("/api/phones");
  const names = JSON.stringify(now.list); // the same as last time? Then leave the list alone. Somebody may be pressing a button in it
  if (names !== last) list.replaceChildren(...now.list.map(makeRow));
  last = names;
  add.classList.toggle("quiet", !scan.hidden); // there's a code already, so now it's your phone's turn
  open.hidden = !now.list.length;
  if (open.hidden) reopen.hidden = true; // the last phone is gone
  away.address.defaultValue = now.away; // it's there until you type in the box yourself

  if (now.waiting && !allow.open) {
    allow.returnValue = ""; // it still has the Yes you gave the last one
    allow.showModal();
  }
  if (!now.waiting && allow.open) {
    allow.close("late");
    message.textContent = "Nobody clicked Yes in time. Click Add a phone for a new code.";
  }
  if (!now.code && !scan.hidden) {
    scan.hidden = true;
    add.classList.remove("quiet");
    if (!now.waiting) message.textContent = "That code expired. Click Add a phone for a new one.";
  }
  if (now.code || now.waiting) timer = setTimeout(look, 2000);
}

allow.addEventListener("close", async () => {
  if (!["yes", "no"].includes(allow.returnValue)) return; // closed without an answer, so it comes back
  const form = allow.querySelector("form");
  const yes = allow.returnValue === "yes";
  await ask("/api/phones/answer", { yes, name: form.name.value });
  message.textContent = yes ? "Phone added." : "Phone not added.";
  form.reset();
  look();
});

away.addEventListener("submit", async (event) => {
  event.preventDefault();
  const line = away.querySelector("p");
  try {
    await ask("/api/phones/away", { address: away.address.value });
    reopen.hidden = true; // those codes still have the old address in them
    line.textContent = away.address.value.trim()
      ? "Saved. Now click Add a phone, and scan the Tailscale code."
      : "No address saved. Your phone only connects at home.";
  } catch (problem) {
    line.textContent = problem.message;
  }
});

function makeRow(phone) {
  const row = copy("phone");
  const day = new Date(phone.since).toLocaleDateString("en-US", { month: "long", day: "numeric" });
  row.querySelector("h3").textContent = phone.name;
  row.querySelector("p").textContent = `Paired on ${day}`;
  row.querySelector("button").addEventListener("click", async () => {
    await ask("/api/phones/remove", { id: phone.id });
    await look();
    const twice = "If you added that phone twice, remove the other one too.";
    message.textContent = list.children.length ? `${phone.name} was removed. ${twice}` : `${phone.name} was removed.`;
    message.focus(); // the button you pressed is gone. So the keyboard goes to the line that says how it went
  });
  return row;
}

function makeCode({ name, link, picture }) {
  const box = copy("code");
  const image = box.querySelector("img");
  if (picture) image.src = picture;
  else image.remove(); // no QR code? Then you type the link into your phone
  box.querySelector("figcaption").textContent = name;
  box.querySelector("p").textContent = link;
  return box;
}

// Something went wrong, and nothing up there caught it? Then say what.
addEventListener("unhandledrejection", (event) => (message.textContent = event.reason.message));
look();
