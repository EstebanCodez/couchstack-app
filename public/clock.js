// The clock for everything that moves on the download bar. You say what you wait for, and it tells you when it's there.
const drawers = []; // what gets drawn again, every time the clock ticks
let waiting = []; // who waits, and for what
let isOn = false;
let last;

// draw gets how long ago the last tick was, and says if something moves.
export const onTick = (draw) => drawers.push(draw);

// Everything in here is in thousandths of a second.
export function until(test) {
  return new Promise((go) => {
    waiting.push({ test, go });
    if (isOn) return;
    isOn = true;
    last = performance.now();
    requestAnimationFrame(tick);
  });
}
export const wait = (time) => until((passed) => (time -= passed) <= 0);

function tick() {
  const now = performance.now();
  const passed = Math.min(250, now - last); // you were on another tab? Then it goes on from where it was
  last = now;
  const isMoving = drawers.map((draw) => draw(passed)).some(Boolean);
  waiting = waiting.filter(({ test, go }) => !test(passed) || go()); // go() gives nothing back, so that one leaves the list
  // Your screen asks for a new picture about 60 times a second. Does nothing move? Then 5 times is plenty.
  if (isMoving) requestAnimationFrame(tick);
  else if (waiting.length) setTimeout(tick, 200);
  else isOn = false;
}
