// The bar of a download. It fills up with pieces, big ones and small ones.
import { onTick, until } from "./clock.js";
import { isCalm } from "./move.js";

// All of this is in pixels of the drawing. Those are bigger than the ones on your screen.
export const floor = 30; // the top of the bar. What's above that is room for a piece that falls
export const high = 7; // how high a piece is
const room = 8; // left and right of the bar, for the glow

const canvas = document.querySelector("#going canvas");
const pen = canvas.getContext("2d");

const colors = {
  dark: { edge: "#31434c", hole: "#080d10", piece: "#5fe3c0", top: "#b4f5e3", low: "#3fb698", flash: "#f2fffb", glow: "#5fe3c0" },
  light: { edge: "#9fb0b8", hole: "#e6edef", piece: "#1c8671", top: "#5fbfa9", low: "#0d5f4f", flash: "#c9fff0", glow: "transparent" },
};
export const color = () => colors[document.documentElement.dataset.theme] ?? colors.dark;

// How it is now. percent is how far the download is, and the pieces can be a bit behind that.
export const bar = { place: canvas.parentElement, wide: 0, pixel: 2 };
let grown; // how much of the hollow bar you see. It grows from left to right
let falling;
let sparks;
export function empty() {
  Object.assign(bar, { percent: 0, pieces: [], isHollow: false, isLooking: false, isStuck: false, isOver: false, wave: null });
  grown = 0;
  falling = null;
  sparks = [];
}
empty();

export const filled = () => bar.pieces.reduce((sum, { size }) => sum + size, 0);
export const ready = () => bar.percent - filled(); // it came in, and it isn't in the bar yet
export const pick = (list) => list[Math.floor(Math.random() * list.length)];

// Cuts an amount into pieces. Never two of the same size next to each other, and no crumbs.
export function cut(total, before = 0) {
  const sizes = [];
  while (total > 0) {
    const fits = [3, 4, 5, 7, 9, 12, 16].filter((size) => total - size > 2 && total !== 2 * size && Math.abs(size - before) > 1);
    const isOne = !sizes.length && total < 13 && Math.random() < 0.6; // a small amount stays whole, most of the time
    before = isOne || !fits.length ? total : pick(fits);
    sizes.push(before);
    total -= before;
  }
  return sizes;
}

// Where a piece goes, and how wide it is. Between two pieces you see a bit of the hole.
export function spot(from, size) {
  const left = Math.round((from * bar.wide) / 100);
  const right = Math.round(((from + size) * bar.wide) / 100);
  return [left, Math.max(1, right - left - (from + size < 100 ? 1 : 0))];
}

// All of it at once, for when you open the page.
export function fill(percent) {
  while (filled() > percent) bar.pieces.pop(); // it can go back too, when you pick another copy
  for (const size of cut(percent - filled(), bar.pieces.at(-1)?.size)) bar.pieces.push({ size, light: 0 });
}

// A piece falls into the bar, from where he had it. It lights up, and sparks fly off.
export async function drop(size, from, time) {
  const [left, wide] = spot(filled(), size);
  falling = { from, left, wide, time, gone: 0 };
  await until(() => !falling);
  size = Math.min(size, ready()); // a fast download can be in already, while he was on his way
  if (size > 0) bar.pieces.push({ size, light: 1 });
  for (let i = 0; i < wide; i += 2) {
    sparks.push({ left: left + i, top: floor, right: Math.random() * 80 - 40, down: -20 - Math.random() * 50, life: 0.35 + Math.random() * 0.4 });
  }
}

// He uses this one too, for what he carries.
export function drawPiece(pen, left, top, wide, size, light = 0) {
  const { piece, top: bright, low, flash, glow } = color();
  const box = (shade, x, y, w, h) => {
    pen.fillStyle = shade;
    pen.fillRect(x * size, y * size, w * size, h * size);
  };
  pen.save();
  Object.assign(pen, { shadowColor: glow, shadowBlur: (4 + 8 * light) * size });
  box(piece, left, top, wide, high);
  pen.restore();
  box(bright, left, top, wide, 1); // the light comes from above, and from the left
  box(bright, left, top, 1, high);
  box(low, left + 1, top + high - 1, wide - 1, 1);
  box(low, left + wide - 1, top + 1, 1, high - 1);
  pen.globalAlpha = light;
  box(flash, left, top, wide, high);
  pen.globalAlpha = 1;
}

onTick((passed) => {
  if (!bar.place.offsetParent) return false; // it isn't on the page now
  const size = Math.max(1, Math.round(2 * devicePixelRatio)); // one pixel of the drawing is this many on your screen
  bar.pixel = size / devicePixelRatio;
  bar.wide = Math.floor(bar.place.clientWidth / bar.pixel);
  move(passed);
  const key = JSON.stringify([size, bar.wide, color(), grown, bar.pieces, bar.wave, falling, sparks]);
  if (key === canvas.key) return false; // nothing moves
  canvas.key = key;
  draw(size);
  return true;
});

function move(passed) {
  if (bar.isHollow) grown = isCalm.matches ? bar.wide : Math.min(bar.wide, grown + passed / 4);
  if (falling && (falling.gone += passed) >= falling.time) falling = null;
  for (const one of sparks) {
    one.life -= passed / 1000;
    one.down += (190 * passed) / 1000; // it falls faster and faster
    one.left += (one.right * passed) / 1000;
    one.top = Math.min(floor, one.top + (one.down * passed) / 1000);
  }
  sparks = sparks.filter(({ life }) => life > 0);

  // It's all in? Then a light runs over the bar, again and again.
  const was = bar.wave;
  if (was !== null) bar.wave = was > 230 ? 0 : was + passed / 9;
  let from = 0;
  for (const one of bar.pieces) {
    const middle = from + one.size / 2;
    from += one.size;
    one.light = was !== null && was <= middle && bar.wave > middle ? 1 : Math.max(0, one.light - passed / 700);
  }
}

function draw(size) {
  const { edge, hole, top } = color();
  const wide = bar.wide + 2 * room;
  const tall = floor + high + 6;
  Object.assign(canvas, { width: wide * size, height: tall * size }); // this wipes it clean too
  Object.assign(canvas.style, { width: `${wide * bar.pixel}px`, height: `${tall * bar.pixel}px`, marginLeft: `${-room * bar.pixel}px` });
  pen.translate(room * size, 0);
  const box = (shade, left, top, wide, high) => {
    pen.fillStyle = shade;
    pen.fillRect(left * size, top * size, wide * size, high * size);
  };
  box(edge, 0, floor, bar.wide, 1); // while he looks for a copy, there's only a line
  if (grown > 2) {
    box(edge, 0, floor, Math.round(grown), high);
    box(hole, 1, floor + 1, Math.round(grown) - 2, high - 2);
  }
  let from = 0;
  for (const one of bar.pieces) {
    const [left, wide] = spot(from, one.size);
    drawPiece(pen, left, floor, wide, size, one.light);
    from += one.size;
  }
  if (falling) {
    const far = falling.gone / falling.time;
    const [left, top] = falling.from;
    const up = falling.time > 200 ? 20 * far * (1 - far) : 0; // from his head it goes up a bit first
    drawPiece(pen, Math.round(left + (falling.left - left) * far), Math.round(top + (floor - top) * far * far - up), falling.wide, size);
  }
  for (const one of sparks) {
    pen.globalAlpha = Math.min(1, one.life * 3);
    box(top, Math.round(one.left), Math.round(one.top) - 1, 1, 1);
  }
  pen.globalAlpha = 1;
}
