// The T. rex. He naps on the search box, and wakes up when you type. In setup he dances while your PC is busy, and he has four dances.
// Every letter is one pixel: # his body, b his belly, d his far leg, k his eye, w the light in it, m his mouth. A dot is empty.
// The numbers are his spots. They light up one by one, from his tail to his head, as far as the download is.
const heads = {
  open: [
    "......########......",
    "....############....",
    "...##############...",
    "...######wkk######..",
    "...##66##kkk######..",
    "...##66##kkk#######.",
    "..#################.",
    ".#########mmmmmmmm..",
    "##################..",
    ".##############.....",
  ],
};
// The same drawing with a few other rows in it. from is the first one that's different.
const change = (old, from, rows) => old.map((row, y) => rows[y - from] ?? row);
heads.shut = change(heads.open, 3, ["...###############..", "...##66###########..", "...##66##kkk#######."]);
heads.happy = change(heads.open, 3, ["...######kkk######..", "...##66#k###k#####..", "...##66############.", "..#################.", ".#########mmmmmmmm..", "##########mmmmm##...", ".###############...."]);

const body = [
  "............###55###............",
  "...........####55####...........",
  ".........#############..........",
  "......##33##44########..........",
  "....####33##44#######bb.........",
  "...#################bbb.........",
  ".....##############bbb..........",
  ".......###########bbb...........",
];
const tails = { // where each one starts: how far to the right, how far down. And then its rows
  mid: [4, 18, ["#", "##", "###", ".#1####", "..##22#", "...#22#"]],
  up: [4, 15, ["#", "##", "###", ".#1#", "..####", "...#22##", "...#22##"]],
  down: [4, 21, ["....####", "..###22#", ".##1#22#", "#####", "##"]],
};
const arms = {
  low: [27, 21, ["##", "##", ".#"]],
  out: [27, 21, ["...#", "####", "##.."]],
  down: [27, 22, ["#", "##", ".#"]],
};
const legs = {
  walkA: ["........########.ddd", "........########.dddd", ".......#######....dddd", "......#####........ddd", ".....###...........dd", ".....####..........dddd"],
  pass: ["........########dddd", "........########dddd", ".........#####.dddd", "..........###...ddd", "..........##....dd", "..........####..dddd"],
  walkB: ["........dddd########", ".......dddd.########", "......dddd...########", ".....ddd.......#####", "....ddd.........###", "....dddd........####"],
  stand: ["........########.dddd", "........#######..dddd", "........#####....dddd", "........###.......dd", "........###.......dd", "........#####.....dddd"],
  kick: [".........########dddddd", ".........#######..dddddd.d", "..........#####.....dddddd", "..........###.........ddd", "..........###", "..........#####"],
  back: [".......########..dddd", ".....########....dddd", "....#####........dddd", "...###...........ddd", "...##.............dd", "..................dddd"],
};
// These are a whole picture each, with nothing loose.
const wholes = {
  nap: [0, 21, [
    "........................########......",
    "......................############....",
    ".....................##############...",
    "............########.###############..",
    "..........####55####################..",
    "........##44##55#####66##k###k#######.",
    "......####44########d66###kkk#########",
    "....##33###########d##################",
    "..####33###########d#######mmmmmmmmm..",
    "###1##2###########d#################..",
    ".#################ddddd.###########...",
  ]],
  front: [11, 10, [
    "......######........",
    "....##########......",
    "...############.....",
    "...#wkk####wkk#.....",
    "...#kkk####kkk#.....",
    "...#kkk####kkk#.....",
    "...############.....",
    "...####k##k####.....",
    "..#m##########m#....",
    "..##mwmmmmmmwm##....",
    "....##########......",
    ".....########.......",
    "....##bbbbbb##......",
    "....#dbbbbbbd#......",
    "....#ddbbbbdd#....#.",
    "....##dbbbbd##...##.",
    "...###bbbbbb###..#1#",
    "...###bbbbbb###.####",
    "...###bbbbbb####22#.",
    "...####bbbb#####22#.",
    "...####....####.##..",
    "..####......####....",
  ]],
  back: [11, 10, [
    "......######........",
    "....##########......",
    "...############.....",
    "...############.....",
    "...#####66#####.....",
    "...#####66#####.....",
    "...############.....",
    "....##########......",
    "....####55####......",
    "....####55####......",
    ".....########.......",
    "....##########......",
    "...#####44#####.....",
    "..######44######....",
    "..#.##########.#....",
    "..#.####33####.#..#.",
    "....####33#####..##.",
    "...############.#1#.",
    "...#####22########..",
    "...###.#22######....",
    "...###...######.....",
    "..####......####....",
  ]],
};
wholes.glad = [11, 10, change(change(wholes.front[2], 3, ["...############.....", "...##k######k##.....", "...#k#k####k#k#....."]), 10, ["....##mmmmmm##......"])]; // from the front, with a big smile

// One picture: 32 rows of 40 letters, with some room around him for a jump. down: how deep he bends his knees. nod: where his
// head goes, to the right and down. jump: how high he is. slide: how far to the right. left: he looks the other way.
export function picture({ whole, head = "open", tail = "mid", arm = "low", leg = "stand", down = 0, nod = [0, 0], jump = 0, slide = 0, left = false }) {
  const rows = Array.from({ length: 32 }, () => Array(40).fill("."));
  const put = (x, y, part) => part.forEach((row, i) => [...row].forEach((letter, j) => letter !== "." && (rows[y + i - jump][x + j + slide] = letter)));
  if (whole) put(...wholes[whole]);
  else {
    const lower = ([x, y, part]) => put(x, y + down, part);
    put(4, 26, legs[leg]);
    lower([16 + nod[0], 10 + nod[1], heads[head]]);
    lower([4, 18, body]);
    lower(tails[tail]);
    lower(arms[arm]);
  }
  // The light comes from above. So the highest pixel of him is lighter (h), in every column.
  for (let x = 0; x < 40; x++) {
    const top = rows.find((row) => row[x] !== ".");
    if (top?.[x] === "#") top[x] = "h";
  }
  return rows.map((row) => (left ? row.reverse() : row).join(""));
}

// Every dance is a list of pictures, and how long each one stays, in thousandths of a second.
const thenLeft = (moves) => [...moves, ...moves.map((move) => ({ ...move, left: !move.left }))]; // the same again, the other way around
const dip = { down: 2, arm: "down" };
const kick = { leg: "kick", nod: [-1, 0], tail: "down", arm: "out" };
const bop = [{ down: 2, nod: [2, 1], tail: "up", arm: "down" }, { down: 1, nod: [1, 0] }, { nod: [-1, -1], tail: "down", arm: "out" }, { down: 1 }];
const turn = [{ arm: "out" }, { whole: "front" }, { left: true, arm: "out" }, { whole: "back" }];
const walk = ["walkA", "pass", "walkB", "pass"];
export const dances = {
  bop: { ms: 165, moves: thenLeft([...bop, ...bop]) },
  moonwalk: { ms: 130, moves: thenLeft(Array.from({ length: 12 }, (_, i) => ({ leg: walk[i % 4], slide: 4 - Math.round(i * 0.7), nod: [i % 4 < 2 ? 0 : -1, 0], arm: i % 4 < 2 ? "low" : "down" }))) },
  kickstep: { ms: 180, moves: thenLeft([dip, kick, dip, { leg: "back", nod: [2, 1], tail: "up", arm: "down" }, dip, kick, { ...dip, tail: "up" }, { head: "happy", nod: [0, -1], jump: 3, leg: "pass", arm: "out", tail: "down" }]) },
  spin: { ms: 120, moves: thenLeft([{ ...dip, tail: "up" }, { ...dip, tail: "up" }, ...turn, ...turn, {}, { whole: "glad", jump: 2 }, ...Array(4).fill({ whole: "glad" })]) },
};

// And what he does the rest of the time. Here ms is how long that one picture stays.
const joy = { head: "happy", leg: "pass", arm: "out", tail: "down" };
const dipped = { head: "happy", down: 2, tail: "up" };
const crouch = { head: "shut", down: 3, tail: "down", arm: "down" };
const flat = { ...crouch, down: 5, nod: [2, 3] }; // halfway up
const lean = { left: true, down: 1, nod: [2, 2], arm: "down" }; // to the left, because that's where your words are
const look = { left: true, nod: [1, 0] };
export const each = (ms, moves) => moves.map((move) => ({ ms, ...move }));
export const scenes = {
  nap: each(100, Array.from({ length: 40 }, (_, i) => ({ whole: "nap", bright: 0.65 - 0.25 * Math.cos((i / 20) * Math.PI) }))), // his spots get brighter and softer, as if they breathe
  wake: [{ ...flat, ms: 250 }, { ...crouch, ms: 250 }, { head: "shut", down: 1, ms: 250 }, { ms: 350 }],
  lieDown: [{ ms: 600 }, { head: "shut", down: 1, ms: 300 }, { ...crouch, ms: 250 }, { ...flat, ms: 250 }],
  stand: [{ ms: 3600 }, { head: "shut", ms: 200 }],
  peek: [...each(180, [{ ...lean, tail: "up" }, lean, { ...lean, tail: "up" }, lean, { ...lean, tail: "up" }, lean]), { ...look, ms: 2000 }, { ...look, head: "shut", ms: 200 }, { ...look, ms: 1500 }], // he wags his tail
  hop: each(140, [dipped, { ...joy, jump: 3 }, { whole: "glad" }, { whole: "glad", jump: 4 }, { ...dipped, left: true }, { ...joy, jump: 3, left: true }, { whole: "glad" }, { whole: "glad", jump: 4 }, { whole: "glad", ms: 900 }]),
  cheer: each(170, [dipped, { ...joy, jump: 4 }, dipped, { ...joy, jump: 3 }, { head: "happy", down: 1 }, { head: "happy", ms: 2500 }]),
};
// Some people get dizzy from things that move, and tell Windows so. Then he has one picture for everything he does.
const calm = { nap: { whole: "nap" }, peek: look, hop: { head: "happy" }, cheer: { head: "happy" } };

const colors = {
  dark: { "#": "#2f9484", h: "#52c4ab", b: "#7fd6c0", d: "#1f655b", k: "#04120e", w: "#ffffff", m: "#14463d", off: "#237567", on: "#e4fff6", glow: "#9dffe2" },
  light: { "#": "#1c8671", h: "#0d5f4f", b: "#8fd3c2", d: "#14705e", k: "#04211a", w: "#ffffff", m: "#063d31", off: "#146a59", on: "#fff3b8", glow: "#ffd84d" },
};

// floor is what he stands on. You tell him what's going on, and he does the rest.
export function makeRex(floor) {
  if (document.documentElement.dataset.rex === "off") return { feel() {}, wonder() {}, hop() {}, cheer() {} }; // you turned him off, under About
  const canvas = document.createElement("canvas");
  canvas.className = "rex";
  canvas.ariaHidden = "true"; // a screen reader reads the downloads, and he has nothing to add
  floor.append(canvas);
  const isCalm = matchMedia("(prefers-reduced-motion: reduce)");
  let mood = "asleep"; // or "busy" with a download, or "waiting" when it's stuck
  let hasWords = false; // is there something in the search box?
  let scene = "nap"; // what he's doing
  let lit = 6; // how many spots are on
  let moves = []; // the pictures that are still to come
  let last; // his last dance
  let timer;

  // He's done with one thing. What's next?
  function plan() {
    const isDown = ["nap", "lieDown"].includes(scene);
    if (mood === "asleep" && !hasWords) return isDown ? "nap" : "lieDown";
    if (isDown) return "wake";
    if (hasWords && (mood === "asleep" || scene === "wake")) return "peek";
    if (mood === "waiting" || scene in dances) return "stand"; // after a dance he takes a breath
    const others = Object.keys(dances).filter((name) => name !== last); // never the same one twice
    return (last = others[Math.floor(Math.random() * others.length)]);
  }

  function start(name) {
    scene = canvas.dataset.scene = name;
    if (isCalm.matches) moves = [{ ...calm[name], ms: name in calm ? 3000 : 1000 }];
    else if (name in scenes) moves = [...scenes[name]];
    else {
      const { ms, moves: steps } = dances[name];
      moves = Array(Math.round(12_000 / (ms * steps.length))).fill(each(ms, steps)).flat(); // about twelve seconds
    }
    step();
  }

  function step() {
    clearTimeout(timer);
    if (!moves.length) return start(plan());
    const move = moves.shift();
    draw(canvas, move, lit);
    if (move.ms > 200) moves.unshift({ ...move, ms: move.ms - 200 }); // a long one goes in bits. So he sees it soon when you pick light mode
    timer = setTimeout(step, Math.min(move.ms, 200));
  }
  start("nap");

  return {
    feel(next, part) { // part is how far it is, from 0 to 1
      lit = Math.floor(part * 6 + 0.001); // 0.001: a computer can make 5.9999 of 6
      if (next === mood) return;
      mood = next;
      if (!["wake", "peek", "hop", "cheer"].includes(scene)) start(plan()); // those are short, so they come to an end first
    },
    wonder(isTyping) { // he wants to know what you type
      hasWords = isTyping;
      if (["wake", "peek", "hop", "cheer"].includes(scene)) return;
      if (isTyping && !["nap", "lieDown"].includes(scene)) start("peek");
      else if (mood === "asleep") start(plan());
    },
    hop: () => start("hop"),
    cheer: () => start("cheer"),
    where: () => canvas.getBoundingClientRect(),
    hide(isGone) { // he's on the download bar now, so there's nobody here
      canvas.style.visibility = isGone ? "hidden" : "";
      if (!isGone) start("stand");
    },
  };
}

// Draws one picture. Every letter becomes a square of whole pixels of your screen, so he's sharp on every one.
export function draw(canvas, move, lit) {
  const size = Math.max(1, Math.round(2 * devicePixelRatio));
  const theme = document.documentElement.dataset.theme;
  const rows = picture(move);
  const key = JSON.stringify([rows, lit, move.bright, size, theme]);
  if (key === canvas.key) return; // it's there already
  canvas.key = key;
  Object.assign(canvas, { width: 40 * size, height: 32 * size }); // this wipes it clean too
  Object.assign(canvas.style, { width: `${(40 * size) / devicePixelRatio}px`, height: `${(32 * size) / devicePixelRatio}px` });
  const pen = canvas.getContext("2d");
  const color = colors[theme] ?? colors.dark;
  const fill = (isMine) => rows.forEach((row, y) => [...row].forEach((letter, x) => isMine(letter) && pen.fillRect(x * size, y * size, size, size)));
  for (const letter of new Set(rows.join("").replaceAll(".", ""))) {
    pen.fillStyle = color[letter] ?? color.off; // a number is a spot, and it's off until it gets its light
    fill((one) => one === letter);
  }
  Object.assign(pen, { fillStyle: color.on, shadowColor: color.glow, shadowBlur: 3.2 * size, globalAlpha: move.bright ?? 1 });
  fill((letter) => letter > 0 && letter <= lit);
}
