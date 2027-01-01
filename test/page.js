// A page that's only pretend, with a clock that the test turns. So a download of ten minutes is over in a second.
import { mock } from "node:test";

export function makePage({ rex = "on", isCalm = false } = {}) {
  let now = 0;
  let waiting = []; // what the page does when your screen asks for a new picture
  mock.timers.enable({ apis: ["setTimeout"] });
  mock.method(performance, "now", () => now);

  const pen = new Proxy({}, { get: () => () => {}, set: () => true }); // it says yes to everything, and draws nothing
  const box = { left: 0, top: 200, right: 340, bottom: 264, width: 340, height: 64 };
  const all = [];
  function makePart(name) {
    const parts = {};
    const part = {
      name, hidden: true, textContent: "", className: "", style: {}, dataset: {}, clientWidth: 340, offsetParent: {},
      classList: { add() {}, remove() {}, toggle() {} },
      matches: (way) => /^\.\w+$/.test(way) && part.className.split(" ").includes(way.slice(1)),
      get parentElement() { return (parts.up ??= makePart("up")); },
      querySelector: (way) => (parts[way] ??= makePart(way)),
      getBoundingClientRect: () => box,
      getContext: () => pen,
      contains: () => false,
      append() {}, replaceChildren() {}, remove() {}, focus() {}, addEventListener() {},
      cloneNode: () => makePart(name),
      animate: () => ({ finished: Promise.resolve() }),
    };
    all.push(part);
    return part;
  }
  const document = makePart("document");
  Object.assign(document, { documentElement: { dataset: { rex } }, body: makePart("body"), createElement: makePart });
  const going = document.querySelector("#going");
  Object.assign(globalThis, {
    document, addEventListener() {}, devicePixelRatio: 1, innerWidth: 1280, location: { hostname: "localhost" },
    matchMedia: () => ({ matches: isCalm }),
    requestAnimationFrame: (work) => waiting.push(work),
  });
  // Lets so many seconds go by, in small steps. look() runs after every step.
  async function pass(seconds, look = () => {}) {
    for (let i = 0; i < seconds * 20; i++) {
      now += 50;
      mock.timers.tick(50);
      for (const work of waiting.splice(0)) work();
      await new Promise(setImmediate); // now everybody who was waiting goes on
      look();
    }
  }
  const see = (name) => going.querySelector(name).textContent;
  return { pass, going, all, words: () => see(".words p"), number: () => see(".number") };
}
