// The download that's on top: its poster, how long it still takes, a number and the bar. The others stay in the list.
import { onPhone, showPoster } from "./ask.js";
import { bar, empty, fill, filled, pick, ready } from "./bar.js";
import { onTick, until, wait } from "./clock.js";
import { fly, isCalm } from "./move.js";
import { makeRex } from "./rex.js";
import { makeRunner } from "./run.js";

const row = document.querySelector("#going");
const [poster, title, line, number, track, swap, watch] = [".poster", "h3", ".words p", ".number", ".track", ".swap", ".button"].map((name) => row.querySelector(name));
export const rex = makeRex(document.querySelector(".find"));

let all; // every download, and what came in lately
let item; // the one that's on top
let oldFile; // when its last file came in, before this download
let last; // what measure() got, the last time
let least; // the number doesn't go below this
let quiet; // how many answers in a row said that nothing comes in
let note; // what it says instead of its own words
let isFree = true; // is he done with the last one?
export const isOnTop = (one) => one.kind === item?.kind && one.number === item.number;

const doing = ({ second, state }) => second ?? state;
const isStuck = () => item.isLost || doing(item) === "stuck";
// Jellyfin gets three minutes to find a new file. So nearly always when it says Ready, you can watch it too.
const isLate = ({ state, came }) => state === "unseen" && Date.now() - new Date(came) > 180_000;
const isHere = () => item.came && item.came !== oldFile && ["ready", "unseen"].includes(doing(item)); // the file is in
const isIn = () => isHere() && (doing(item) === "ready" || isLate(item)); // and you can watch it
const isBusy = () => !isPassed() && (item.isLost || item.percent !== undefined || item.state === "searching" || isHere());
// It doesn't move, or it isn't found yet, and another one does come in. Then that one goes on top.
const isPassed = () => (bar.isStuck || (bar.isLooking && !filled())) && all.some((one) => doing(one) === "downloading");
const isIdle = () => bar.isStuck && ready() < 1; // nothing comes in, and what was there is in the bar

// One that's coming in goes on top. Is there none? Then one that it's looking for, or else one that waits for something.
const ways = [(one) => doing(one) === "downloading", ({ state }) => state === "searching", ({ percent }) => percent !== undefined];
const first = () => ways.map((way) => all.find(way)).find(Boolean);

// The page has a new answer. Radarr doesn't answer? Then lost.movie is true, because its downloads aren't in there now.
// drawList is for when the one on top goes back to the list.
export function tell(items, lost, drawList) {
  const isNew = all !== undefined; // no? Then you opened the page a moment ago, and he's at work already
  all = items;
  if (isFree) return follow(isNew, drawList);
  if (!item) return;
  const gone = { ...item, state: "gone", second: undefined, percent: undefined, isLost: false };
  const app = item.kind === "movie" ? "Radarr" : "Sonarr";
  item = all.find(isOnTop) ?? (lost[item.kind] ? { ...item, isLost: true, left: `Waiting for ${app} to answer.` } : gone);
  update();
}

// What happens to one download, from the top down. Each await takes as long as it takes.
async function follow(isNew, drawList) {
  item = first();
  if (!item) return;
  isFree = false;
  oldFile = item.came;
  last = {};
  quiet = 5; // it doesn't come in yet? Then he waits for it
  empty();
  number.textContent = "";
  poster.style.visibility = ""; // the last one flew away
  poster.replaceChildren(document.createElement("img"));
  showPoster(item, row);
  row.className = "";
  row.hidden = false;
  update();
  if (!bar.isLooking) fill(bar.percent); // this is in already
  shown = filled();
  bar.isHollow = shown > 0;
  drawList(); // it's not in there now
  let isHome = isIdle(); // nothing to do for him yet? Then he sleeps on
  if (!isHome) await helper.start(isNew);

  if (bar.isLooking) {
    await say(item.words, helper.look); // he finishes his round, also when it's found already
    if (!bar.isOver && !item.isLost) await say("Found one.", helper.find);
    else if (item.looked) await say("No good download found.", helper.shake);
  }
  while (isBusy()) {
    bar.isHollow = true;
    drawWords();
    const hasWork = () => filled() < 100 && !isIdle();
    if (hasWork()) {
      if (isHome) await helper.start(true); // it goes on, or you picked another copy
      isHome = false;
      await helper.bring();
    } else if (!isHome) { // all of it is here? Then he dances and goes home, also when your library isn't ready for it
      sayReady();
      if (filled() === 100 && !isStuck()) await helper.cheer(); // nothing comes in? Then he only goes home
      await helper.goHome();
      isHome = true;
    } else if (!isIn()) await until(() => isIn() || !isBusy() || hasWork());
    else break;
  }
  if (isIn()) {
    sayReady();
    await leave();
    close(drawList);
  } else {
    const way = isHome || helper.goHome(); // it goes back to the list right away, while he's on his way
    close(drawList);
    await way;
  }
  isFree = true;
  follow(true, drawList); // the next one
}

function close(drawList) {
  const hadKeyboard = row.contains(document.activeElement);
  item = null;
  row.hidden = true;
  drawList();
  if (!hadKeyboard || onPhone) return;
  const back = document.getElementById(row.dataset.id); // is it in the list again? Then the keyboard goes along
  (back?.querySelector(".swap:not([hidden])") ?? back ?? document.querySelector("#box")).focus();
}

// Says something else, as long as the work takes.
async function say(words, work) {
  note = words;
  drawWords();
  await work();
  note = null;
}

// How far it is. A season can come in as loose episodes. Then the ones that are in count too, and the ones that Sonarr still looks for.
function measure({ percent, second, episodes = { done: 0, coming: 1, missing: 1 } }) {
  if (percent === undefined) return bar.percent;
  const { done, coming, missing } = episodes;
  const isSame = String([done, coming, missing]) === last.counts;
  if ((second && !last.second) || (isSame && percent < last.percent - 3)) least = 0; // you picked another copy
  else if (!isSame) least = bar.percent < 100 ? bar.percent : 0; // one more, or one less. Only a full bar goes back for that
  last = { percent, second, counts: String([done, coming, missing]) };
  return Math.max(least, Math.floor((100 * done + coming * percent) / (done + missing) + 0.001));
}

// What the answer means for the bar
function update() {
  row.dataset.id = `${item.kind}-${item.number}`;
  title.textContent = item.title; // you can add a season while the first one comes in
  bar.percent = isHere() ? 100 : measure(item);
  bar.isLooking = item.state === "searching";
  quiet = isStuck() ? quiet + 1 : 0;
  bar.isStuck = quiet > 5; // half a minute. A download often stops for a moment
  bar.isOver = isIn() || !isBusy();
  if (filled() > bar.percent) fill(bar.percent); // you picked another copy, so it starts again
  if (ready() > 50) fill(bar.percent - 20); // you were on another tab for a while
  if (row.className === "done" && !isIn()) { // you asked for more of it, right after it was ready
    row.className = "";
    bar.wave = null;
  }
  sayReady(); // he can still be dancing
  drawWords();
}

// It's all in the bar, and you can watch it.
function sayReady() {
  if (!isIn() || filled() < 100 || row.matches(".done")) return;
  row.className = "done";
  number.textContent = "Ready";
  if (!isCalm.matches) bar.wave = 0; // a light goes through the bar
  drawWords();
}

function drawWords() {
  if (row.matches(".gone")) return; // it's leaving
  const isDone = row.matches(".done");
  const own = bar.percent < 100 || item.isLost ? (item.left ?? item.words) : "Almost there.";
  line.textContent = isDone ? "It's in your Library." : ((!item.isLost && note) || own);
  row.className = isDone ? "done" : bar.isStuck && !note ? "stuck" : "";
  // Nothing to tell yet? Then the words go softer and brighter.
  line.className = !isDone && !bar.isStuck && (bar.isLooking || bar.percent === 100) ? "busy" : "";
  track.ariaValueNow = bar.percent; // what a screen reader says
  swap.href = `copies.html?kind=${item.kind}&number=${item.number}`;
  const hadKeyboard = document.activeElement === swap;
  swap.hidden = onPhone || isDone || !["downloading", "stuck"].includes(doing(item));
  if (hadKeyboard && swap.hidden) row.focus({ preventScroll: true });
  watch.hidden = !isDone || !item.link;
  watch.href = item.link ?? "";
}

// The number follows the bar, and not the download. So it goes up when he puts a piece in.
let shown = 0;
onTick((passed) => {
  if (row.hidden || row.matches(".done")) return false;
  const now = filled();
  const isUp = now > shown;
  shown = isUp && !isCalm.matches ? Math.min(now, shown + passed / 45) : now;
  number.textContent = bar.isHollow ? `${Math.floor(shown)}%` : "";
  number.classList.toggle("up", isUp);
  return isUp;
});

// It stays for a moment, and then it goes to your Library.
async function leave() {
  await wait(4000);
  let most = 60_000; // are you about to press Watch? Then it stays a bit longer
  const isNear = `${onPhone ? "" : ":hover, "}:focus-visible, :has(:focus-visible)`; // a phone thinks that your last tap is a mouse
  await until((passed) => (most -= passed) < 0 || !row.matches(isNear));
  await fly(poster);
  row.className = "done gone";
  await wait(600);
}

// Is he off, or do you not want things to move? Then the bar fills up by itself: the last piece grows, until it's big enough.
let wanted = 0; // how big this piece gets
const byItself = {
  start: async () => rex.feel("busy", filled() / 100),
  look: () => until(() => !bar.isLooking || bar.isOver),
  find: () => wait(1000),
  shake: () => wait(1500),
  async bring() {
    await until(() => ready() > 0 || bar.isOver || bar.isStuck || filled() === 100);
    if (ready() <= 0) return;
    let last = bar.pieces.at(-1);
    if (!last || last.size >= wanted) {
      wanted = pick([3, 5, 7, 9, 12, 16].filter((one) => one !== last?.size));
      bar.pieces.push((last = { size: 0, light: 0 }));
    }
    last.size += Math.min(ready(), wanted - last.size);
    await wait(300); // a lot at once? Then you see them come one by one
    rex.feel("busy", filled() / 100);
  },
  async cheer() {
    rex.cheer();
    await wait(6000);
  },
  goHome: async () => rex.feel("asleep", 1),
};
const isOff = document.documentElement.dataset.rex === "off";
const helper = isOff || isCalm.matches ? byItself : makeRunner(rex);
