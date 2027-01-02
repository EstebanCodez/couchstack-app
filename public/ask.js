// How the page talks to the middleman. Every other file uses these.

// Your PC only lets this page in as localhost or 127.0.0.1. Any other name means: this is a phone.
export const onPhone = !["localhost", "127.0.0.1"].includes(location.hostname);

// Ask something. Gives back the answer, or an error with a sentence you can show.
// A PC that's asleep doesn't say no. It says nothing. So a phone gives up after this many seconds.
export async function ask(address, send, seconds = 35) {
  const options = send ? {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(send),
  } : {};
  if (onPhone) options.signal = AbortSignal.timeout?.(seconds * 1000); // ?. because iOS 15 doesn't have this one
  let reply, answer;
  try {
    reply = await fetch(address, options);
    answer = await reply.json().catch((problem) => {
      if (problem.name !== "SyntaxError") throw problem; // the line broke halfway
    });
  } catch {
    const help = location.hostname.endsWith(".ts.net") // you're away from home
      ? "Make sure Tailscale is on, on this phone and on your PC. Your PC also has to be awake, with Couchstack open."
      : "Make sure it's awake, with Couchstack open. If that doesn't help, check your Wi-Fi, then add this phone again on your PC.";
    if (onPhone) throw new Error(`Can't reach your PC. ${help}`, { cause: "lost" });
    throw new Error("Couchstack isn't running. Open it, then try again.");
  }
  // Tailscale answers for a PC that doesn't, but with nothing in it.
  if (!answer) throw new Error("Your PC is on, but Couchstack isn't running. Open it there.");
  if (!reply.ok) throw new Error(answer.error);
  return answer;
}

// Make a copy of a template from the page.
export function copy(id) {
  const made = document.getElementById(id).content.firstElementChild.cloneNode(true);
  // Ten buttons that all say "Add"? Somebody who can't see the page hears the title with each of them.
  const title = made.querySelector("h3");
  for (const one of made.querySelectorAll("button, a, input, progress")) one.ariaDescribedByElements = [title];
  return made;
}

// Put text in something and show it. No text? Then hide it.
export function say(element, text) {
  element.textContent = text ?? "";
  element.hidden = !text;
}

// "Loading..." that goes softer and brighter, so you see that it's still busy. The next text takes its place.
export function loading(element, words) {
  const text = document.createElement("span");
  text.className = "busy";
  text.textContent = words;
  element.replaceChildren(text);
  element.hidden = false;
}

// Show a poster. When there isn't one, or it doesn't load, the empty box stays.
export function showPoster(item, element) {
  const image = element.querySelector("img");
  image.addEventListener("error", () => image.remove());
  if (item.poster) image.src = item.poster;
  else image.remove();
}

// Many people click everything twice. After the first click a window can be gone, or a row, or you're on another page.
// The second click would press whatever is in that spot by then. So it doesn't count. detail says which click it is.
// An Android phone also says 2 when you quickly tap the boxes of two seasons under each other. So look how far apart the two were.
let before, now;
addEventListener("mousedown", (event) => ([before, now] = [now, event]), true); // a finger does this too
addEventListener("click", (event) => {
  const apart = before ? Math.hypot(now.clientX - before.clientX, now.clientY - before.clientY) : 0;
  if (event.detail < 2 || apart > 30) return;
  event.preventDefault();
  event.stopPropagation();
}, true); // true: this hears it before the button does
