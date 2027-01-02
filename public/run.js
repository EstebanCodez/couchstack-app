// The T. rex on the download bar. He runs off your screen, comes back with a new piece, and puts it in the bar.
import { bar, color, cut, drawPiece, drop, filled, floor, high, pick, ready, spot } from "./bar.js";
import { onTick, until, wait } from "./clock.js";
import { dances, draw, each, scenes } from "./rex.js";

// How he moves his feet, when he goes to the left or to the right. The number is how fast he goes that way.
const steps = ["walkA", "pass", "walkB", "pass"];
const running = (left) => steps.map((leg, i) => ({ leg, left, ms: 62, down: i % 2, arm: i % 2 ? "down" : "low", tail: i % 2 ? "mid" : "up", nod: [1, 0] }));
const hauling = (left) => running(left).map((move) => ({ ...move, ms: 80, down: move.down + 1, arm: "out" })); // with something heavy
const sniffing = (left) => steps.map((leg, i) => ({ leg, left, ms: 120, down: 3, nod: [2, i % 2 ? 5 : 4], arm: "down", tail: i % 2 ? "up" : "mid" }));
const speeds = new Map([[running, 128], [hauling, 88], [sniffing, 52]]);

const crouch = { down: 3, tail: "up", arm: "down" };
const inAir = { leg: "pass", arm: "out", tail: "down" };
const signs = { "?": [".###.", "#...#", "....#", "..##.", "..#..", ".....", "..#.."], "!": ["#", "#", "#", "#", "#", ".", "#"] };
const [side, above] = [26, 34]; // room around him, for what he carries. In pixels of the drawing, like everything here

export function makeRunner(rex) {
  // A field as big as the page. What goes over the edge of it, you don't see. So he can run off your screen.
  const field = document.createElement("div");
  const box = document.createElement("div");
  const him = document.createElement("canvas");
  const load = document.createElement("canvas"); // what he carries, in front of him
  field.className = "field";
  field.ariaHidden = "true";
  box.append(him, load);
  field.append(box);
  field.hidden = true;
  document.body.append(field);

  let isOut = false; // is he away from the search box?
  let x = 0; // where he is on the bar, from 0 to 1
  let place = () => home(); // where his picture goes: how far to the right, and how far down his feet are
  let way; // he's on his way to somewhere: { path, time, gone }
  let moves = [{}]; // his pictures
  let isAgain = true; // and when those are done, do they start again?
  let at = 0; // which one is on now
  let left = 0; // how long that one stays
  let carried = []; // the sizes of the pieces that he has
  let inMouth = false; // a small one goes in his mouth, and the others on his head
  let sign = null; // the ? or ! above him
  let lastDance;

  // He's on the search box, or he's out here. There's only one of him.
  function goOut(isAway) {
    isOut = isAway;
    field.hidden = !isAway;
    rex.hide(isAway);
    if (isAway) show(); // right away, so you never see him where he was the last time
  }

  // Places on the page. They're asked again for every picture, because the page can change while he runs.
  const inField = ({ left, top }) => [left - field.getBoundingClientRect().left, top - field.getBoundingClientRect().top];
  function onBar(far) {
    const [left, top] = inField(bar.place.getBoundingClientRect());
    return [left + far * bar.wide * bar.pixel, top + floor * bar.pixel];
  }
  const home = () => {
    const { left, bottom } = rex.where();
    return inField({ left, top: bottom });
  };
  const offScreen = () => [field.clientWidth + 10, onBar(0)[1]];

  function pose(next, again = true) {
    [moves, isAgain, at] = [next, again, 0];
    left = moves[0].ms ?? 150;
  }
  async function play(next) {
    pose(next, false);
    await wait(next.reduce((sum, { ms }) => sum + ms, 0));
  }
  async function go(path, time) { // path gets how far he is, from 0 to 1, and says where that is
    way = { path, time, gone: 0 };
    await until(() => way.gone >= time);
    way = null;
  }

  async function walk(to, how = running) {
    const from = x;
    const far = Math.abs(to - from) * bar.wide;
    if (far < 1) return;
    pose(how(to < from));
    await go((part) => onBar(from + (to - from) * part), Math.min(2600, (far / speeds.get(how)) * 1000)); // a long way? Then he goes faster
    x = to;
  }

  // From one place to another, through the air. Down he falls faster and faster, and up he goes slower and slower.
  async function leap(to, high) {
    await play([{ ...crouch, left: true, ms: 110 }]);
    pose([{ ...inAir, head: "happy", left: true }]);
    const from = place;
    field.classList.add("up"); // in front of the search box
    await go((part) => {
      const [[left, top], [right, down]] = [from(), to()];
      const fall = down > top ? part * part : 1 - (1 - part) * (1 - part);
      return [left + (right - left) * part, top + (down - top) * fall - high * bar.pixel * 4 * part * (1 - part)];
    }, 620);
    field.classList.remove("up");
    place = to;
  }

  // From the end of the bar, off the screen. And the same way back.
  async function jump(isOut) {
    const start = 1 - (isOut ? 26 : 30) / bar.wide;
    const far = () => offScreen()[0] - onBar(start)[0];
    const time = Math.min(1.1, Math.max(0.36, far() / 340)); // in seconds
    if (isOut) await play([{ ...crouch, down: 2, ms: 70 }]);
    pose([{ ...inAir, left: !isOut }]);
    await go((part) => {
      const now = isOut ? part : 1 - part;
      const [left, top] = onBar(start);
      return [left + far() * now, top - 230 * now * time + 350 * (now * time) ** 2];
    }, time * 1000);
    x = start;
    place = isOut ? offScreen : () => onBar(x);
    if (!isOut) await play([{ ...crouch, left: true, ms: 90 }]);
  }

  const wides = () => carried.map((size) => Math.max(2, Math.round((size * bar.wide) / 100) - 1));
  // Where a piece is, when he has it. nod is how far his head is to the right, and down.
  function spotOf(i, wide, { nod = [0, 0], down = 0, jump = 0, slide = 0, left }) {
    const top = 10 + nod[1] + down - jump;
    const isBite = i === 0 && inMouth;
    const from = isBite ? 33 + nod[0] : Math.round(26 + nod[0] - wide / 2);
    return [(left ? 40 - from - wide : from) + slide, isBite ? top + 4 : top - (carried.length - i) * high];
  }

  // He puts one in the bar. Is there no room to stand next to it? Then he does it from the other side.
  async function put(size) {
    const [start, wide] = spot(filled(), size);
    const isLeft = start + wide + 22 <= bar.wide;
    const isHeavy = carried.reduce((sum, one) => sum + one, 0) > 9;
    await walk((isLeft ? start + wide - 7 : start - 33) / bar.wide, isHeavy ? hauling : running);
    const bend = { ...crouch, left: isLeft, nod: [2, 5] };
    await play([{ left: isLeft, down: 1, ms: 50 }, { ...bend, ms: 90 }]);
    const [right, down] = spotOf(0, wide, bend);
    const from = [x * bar.wide + right, floor - 32 + down];
    carried.shift();
    const time = inMouth ? 110 : 250;
    inMouth = false;
    await drop(size, from, time);
    await play([{ left: isLeft, ms: 90 }]);
  }

  const dance = () => {
    lastDance = pick(Object.keys(dances).filter((name) => name !== lastDance));
    const { ms, moves } = dances[lastDance];
    pose(each(ms, moves));
    return ms * moves.length; // how long it takes, and then it starts again
  };
  const toMiddle = () => walk(0.5 - 20 / bar.wide);

  // Every tick: his next picture, and where it goes.
  onTick((passed) => {
    if (!isOut) return false;
    left -= passed;
    while (left <= 0) {
      if (at === moves.length - 1 && !isAgain) left = Infinity; // the last one stays
      else {
        at = (at + 1) % moves.length;
        left += moves[at].ms ?? 150;
      }
    }
    if (way) way.gone = Math.min(way.time, way.gone + passed);
    show();
    return place !== offScreen || Boolean(way); // he's gone? Then nothing moves
  });

  function show() {
    const [right, down] = way ? way.path(way.gone / way.time) : place();
    const whole = (number) => Math.round(number * devicePixelRatio) / devicePixelRatio; // never half a pixel, or he gets blurry
    box.style.transform = `translate(${whole(right)}px, ${whole(down - 32 * bar.pixel)}px)`;
    draw(him, moves[at], Math.floor(filled() * 0.06 + 0.001));
    drawLoad(moves[at]);
  }

  function drawLoad(move) {
    const size = Math.round(bar.pixel * devicePixelRatio);
    const sizes = wides();
    const spots = sizes.map((wide, i) => spotOf(i, wide, move));
    const key = JSON.stringify([size, spots, sizes, sign, move.left, color()]);
    if (key === load.key) return;
    load.key = key;
    Object.assign(load, { width: (40 + 2 * side) * size, height: (32 + above) * size });
    Object.assign(load.style, { width: `${(40 + 2 * side) * bar.pixel}px`, left: `${-side * bar.pixel}px`, top: `${-above * bar.pixel}px` });
    const pen = load.getContext("2d");
    pen.translate(side * size, above * size);
    spots.forEach(([right, down], i) => drawPiece(pen, right, down, sizes[i], size));
    if (!sign) return;
    const { top, glow } = color();
    Object.assign(pen, { fillStyle: top, shadowColor: glow, shadowBlur: 5 * size });
    const shape = signs[sign];
    const start = move.left ? 16 - shape[0].length : 24;
    shape.forEach((row, y) => [...row].forEach((dot, i) => dot === "#" && pen.fillRect((start + i) * size, y * size, size, size)));
  }

  // What the row on top asks him to do
  return {
    async start(isNew) {
      await wait(1); // the row is on the page for the first time. Now we know how wide the bar is
      const [start, wide] = spot(0, filled());
      const end = start + wide;
      const to = filled() ? (end + 32 <= bar.wide ? end + 3 : end - 38) / bar.wide : 0.4;
      const there = () => onBar(to);
      if (!isNew) place = there; // you opened the page a moment ago, and he's at work already
      pose([{ left: true }]);
      goOut(true);
      if (isNew) await leap(there, 18);
      x = to;
      place = () => onBar(x);
      await play([{ ...(isNew && crouch), left: true, ms: 90 }, { left: true, ms: isNew ? 60 : 600 }]);
    },

    async look() {
      sign = "?";
      for (let to = 0.18; ; to = to < 0.5 ? 0.55 + Math.random() * 0.2 : 0.18 + Math.random() * 0.15) {
        await walk(to, sniffing);
        await play([{ ...sniffing(to < 0.5)[1], ms: 380 }, { left: to < 0.5, ms: 260 }]);
        if (!bar.isLooking && to > 0.5) break;
      }
      sign = null;
    },

    async find() {
      sign = "!";
      const joy = { ...inAir, head: "happy", jump: 3, ms: 180 };
      await play([joy, { head: "happy", down: 2, ms: 150 }, joy, { head: "happy", ms: 450 }]);
      sign = null;
    },

    async shake() {
      const no = (left) => ({ left, down: 1, head: "shut", ms: 170 });
      const sad = { ...crouch, head: "shut", nod: [1, 4], tail: "down", ms: 1000 };
      await play([{ ms: 300 }, no(true), no(false), no(true), no(false), sad, { left: true, ms: 250 }]);
    },

    async bring() {
      if (bar.isStuck && ready() < 1) { // nothing comes in? Then he waits here
        pose(scenes.stand);
        return until(() => bar.isOver || !bar.isStuck || ready() >= 1);
      }
      if (filled() === 100) { // it's all in the bar, and not in your library yet. So he dances until it is
        await toMiddle();
        let time = 3 * dance(); // and then another one
        return until((passed) => (time -= passed) < 0 || bar.isOver || bar.isStuck || filled() < 100);
      }
      await walk(1 - 26 / bar.wide);
      await jump(true);
      const last = bar.pieces.at(-1)?.size ?? 0;
      const enough = pick([2, 4, 7, 11].filter((size) => Math.abs(size - last) > 1));
      await wait(900);
      let time = 0; // a slow one? Then he comes with what there is, and he's gone a bit longer
      await until((passed) => {
        time += passed;
        if (bar.isOver || bar.isStuck || bar.percent === 100) return true;
        return bar.percent < 97 && ready() !== last && ready() >= (time > 45_000 ? 2 : enough); // no crumbs at the end
      });
      carried = cut(ready(), last);
      inMouth = wides()[0] <= 10;
      carried.length = Math.min(carried.length, inMouth ? 3 : 2); // he can't carry more. The rest comes the next time
      await jump(false);
      while (carried.length) await put(carried[0]);
    },

    async cheer() {
      await toMiddle();
      await play(scenes.cheer.slice(0, 5));
      dance();
      await wait(5200);
    },

    async goHome() {
      const [left, top] = place();
      place = () => [left, top]; // the row under him can go away now
      await leap(home, 34);
      goOut(false);
    },
  };
}
