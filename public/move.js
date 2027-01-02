// Things that slide over the page.
export const isCalm = matchMedia("(prefers-reduced-motion: reduce)"); // some people get dizzy from things that move

// The cards slide to their new spots, when there's less room for them or more. They don't jump.
// change is what you do to the page. After that we look where each one went, and it slides there from its old spot.
export function glide(cards, change) {
  const where = (card) => card.getBoundingClientRect();
  const old = cards.map(where);
  change();
  // Were you about to press Add? Another movie can be under your mouse now. So these cards don't hear a click yet.
  const hear = (how) => cards.forEach((card) => (card.style.pointerEvents = how));
  hear("none");
  setTimeout(hear, 600, "");
  if (isCalm.matches || (innerWidth < 901 && scrollY > 200)) return; // on a phone, further down, you see nothing of it
  cards.forEach((card, i) => {
    const now = where(card);
    const from = { transformOrigin: "0 0", transform: `translate(${old[i].left - now.left}px, ${old[i].top - now.top}px) scale(${old[i].width / now.width})` };
    card.animate([from, { transformOrigin: "0 0", transform: "none" }], { duration: 550, easing: "cubic-bezier(0.3, 0.8, 0.3, 1)" });
  });
}

// The poster goes to your Library, in the menu. That one lights up when it's there.
export async function fly(poster) {
  const goal = document.querySelector('nav a[href="library.html"]');
  if (isCalm.matches || !goal.offsetParent || !poster.querySelector("img")) return;
  const from = poster.getBoundingClientRect();
  const to = goal.getBoundingClientRect();
  const copy = poster.cloneNode(true);
  copy.classList.add("flying");
  Object.assign(copy.style, { left: `${from.left}px`, top: `${from.top}px`, width: `${from.width}px` });
  document.body.append(copy);
  poster.style.visibility = "hidden";
  const right = to.left + to.width / 2 - from.left - 8;
  const down = to.top - from.top;
  const end = { translate: `${right}px ${down}px`, scale: 16 / from.width, opacity: 0.2 };
  await copy.animate([{}, { translate: `${right / 2}px ${down * 0.9}px`, scale: 0.5, offset: 0.6 }, end], { duration: 1100, easing: "ease-in-out" }).finished;
  copy.remove();
  goal.classList.add("got");
  setTimeout(() => goal.classList.remove("got"), 2600);
}
