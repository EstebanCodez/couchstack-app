import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { readDownloads } from "../server/qbittorrent.js";
import { describe } from "../server/words.js";

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

// A movie with one download. Change what's different about it.
const movie = ({ line, download, ...extra }) =>
  describe({
    app: "Radarr",
    lines: [{ downloadId: "A", statusMessages: [], ...line }],
    downloads: new Map(download ? [["A", { state: "downloading", size: 100, amount_left: 60, eta: 360, ...download }]] : []),
    health: [],
    added: ago(500),
    wanted: true,
    out: true,
    ...extra,
  });

test("a download gets a number and a time", () => {
  assert.equal(movie({ download: {} }).words, "Downloading, 40%. About 6 minutes left.");
  assert.equal(movie({ download: { eta: 60 } }).words, "Downloading, 40%. About 1 minute left.");
  assert.equal(movie({ download: { eta: 20 } }).words, "Downloading, 40%. About a minute left.");
  assert.equal(movie({ download: { eta: 3 * 3600 } }).words, "Downloading, 40%. About 3 hours left.");
  assert.equal(movie({ download: { eta: 3 * 86_400 } }).words, "Downloading, 40%. About 3 days left.");
  assert.equal(movie({ download: { eta: 8_640_000 } }).words, "Downloading, 40%."); // it has no idea
  assert.match(movie({ download: { size: 1000, amount_left: 1 } }).words, /^Downloading, 99%/); // 100% means it's in
});

test("next to a big number there's room for a few words", () => {
  const left = (extra) => movie(extra).left;
  assert.equal(left({ download: {} }), "About 6 minutes left.");
  assert.equal(left({ download: { eta: 8_640_000 } }), "Downloading."); // it has no idea
  assert.equal(left({ download: { state: "metaDL" } }), "Getting the details.");
  assert.equal(left({ download: {}, paused: true }), "Paused. Waiting for your VPN.");
  assert.equal(left({ download: {}, here: true }), "Another copy. About 6 minutes left.");
  assert.equal(left({ download: { state: "stalledDL" } }), undefined); // what's wrong is in the long one
});

test("how far it is: the page needs a number before it makes a bar", () => {
  const { percent, state } = movie({ lines: [], looked: ago(1) });
  assert.deepEqual([percent, state], [undefined, "searching"]);
  assert.equal(movie({ line: { downloadId: undefined } }).percent, 0); // found, and it starts soon
  assert.equal(movie({}).percent, 100); // qBittorrent is done with it
  assert.equal(movie({ downloads: null }).isLost, true); // qBittorrent doesn't answer. Then the bar stays where it was
  assert.equal(movie({ downloads: null, here: true }).isLost, undefined);
});

test("a few episodes at once: the time is for the slowest one", () => {
  const words = (...times) => {
    const downloads = new Map(times.map((eta, i) => [`D${i}`, { state: "downloading", size: 100, amount_left: 60, eta }]));
    return movie({ lines: times.map((_, i) => ({ downloadId: `D${i}` })), downloads }).words;
  };
  assert.equal(words(60, 2400), "Downloading, 40%. About 40 minutes left.");
  assert.equal(words(60, 8_640_000), "Downloading, 40%."); // no idea about one of them is no idea at all
});

test("nobody sent a piece for days: say so, and how to get another copy", () => {
  const quiet = (state, days) => movie({ download: { state, last_activity: Date.now() / 1000 - days * 86_400 } }).words;
  for (const state of ["stalledDL", "metaDL"]) {
    assert.match(quiet(state, 3), /^Nothing has downloaded for 3 days\. If your PC and VPN were on, .*(click Remove|on your PC|click Pick another copy)\.$/);
    assert.doesNotMatch(quiet(state, 0.5), /^Nothing has/);
  }
  assert.match(quiet("queuedDL", 3), /^Waiting for its turn/); // that one hasn't started
  assert.match(quiet("stoppedDL", 3), /^Paused in qBittorrent/); // and you stopped this one yourself
});

test("a moment without a piece isn't a problem: it has to connect first", () => {
  const still = (seconds) => movie({ download: { state: "stalledDL", eta: 8_640_000, since: Date.now() / 1000 - seconds } });
  assert.deepEqual([still(20).words, still(20).state], ["Downloading, 40%.", "downloading"]);
  assert.match(still(300).words, /^Nobody is sharing/);
});

test("qBittorrent's own clock stands still when nothing comes in, so we keep the time", async (t) => {
  const now = Date.now() / 1000;
  let one = { hash: "one", state: "stalledDL", time_active: 2, last_activity: now - 3600 };
  const server = createServer((_, res) => res.end(JSON.stringify([one]))).listen(0);
  t.after(() => server.close());
  await once(server, "listening");
  const app = { name: "qBittorrent", type: "qbittorrent", address: `http://localhost:${server.address().port}`, key: "x" };
  const look = async (state) => {
    one = { ...one, state };
    return Math.round(((await readDownloads(app)).get("ONE").since - now) / 60); // minutes after this test began
  };
  assert.equal(await look("stalledDL"), -60); // never seen before? Then since the last piece
  assert.equal(await look("queuedDL"), 0);
  assert.equal(await look("stalledDL"), 0); // it was its turn, a moment ago
  t.mock.timers.enable({ apis: ["Date"], now: (now + 600) * 1000 });
  assert.equal(await look("stalledDL"), 0); // ten minutes later it's still that same moment
  assert.equal(await look("downloading"), 10); // and this began just now
});

test("while it's looking, it says so. After that you see when it looked", () => {
  const looked = (extra) => movie({ lines: [], looked: ago(180), ...extra });
  assert.match(looked({ searching: true }).words, /^Looking for/); // a search can take two minutes
  assert.equal(looked({}).looked, "Last searched 3 hours ago");
  assert.match(looked({ looked: ago(1) }).words, /^Looking for/); // what it found can take a minute to show up
});

test("Radarr stopped and started again in the middle of a download: then it isn't looking", () => {
  const back = (looked, started) => movie({ lines: [], looked: ago(looked), justStarted: started && ago(started) });
  assert.deepEqual([back(1, 0.2).words, back(1, 0.2).isLost], ["Radarr started a moment ago. Give it a minute.", true]); // the page keeps the bar where it was
  assert.equal(back(0.2, 1).state, "searching"); // you added it after Radarr started
  assert.equal(back(0.2, false).state, "searching");
});

test("an old download that Sonarr doesn't want says nothing about the one you picked", () => {
  const old = { downloadId: "OLD", statusMessages: [{ title: "a", messages: ["Not an upgrade for existing episode file(s)."] }] };
  const look = (lines) => describe({ app: "Sonarr", here: true, lines, health: [], downloads: new Map([["NEW", { state: "downloading", size: 100, amount_left: 60, eta: 60 }]]) });
  assert.equal(look([old]).words, "Ready.");
  const { words, percent } = look([old, { downloadId: "NEW" }]);
  assert.match(words, /^Ready\. Other copy: Downloading, 40%/);
  assert.equal(percent, 40);
});

test("qBittorrent's words become ours", () => {
  assert.match(movie({ download: { state: "stalledDL" } }).words, /^Nobody is sharing/);
  assert.match(movie({ download: { state: "metaDL", size: -1 } }).words, /^Getting the details/);
  assert.match(movie({ download: { state: "stoppedDL" } }).words, /^Paused in qBittorrent/);
});

test("Radarr's words become ours", () => {
  const said = (text) => movie({ line: { statusMessages: [{ title: "a file", messages: [] }, { title: "b", messages: [text] }] } });
  assert.match(said("No files found are eligible for import in /downloads/x").words, /^Downloaded, but Radarr can't use it\. .*(click Remove|Pick another copy)\.$/);
  assert.match(said("Not enough free space. Needed 4 GB").words, /^Your drive is full/);
  assert.equal(said("The moon is in the way").words, "Radarr says: The moon is in the way"); // a new one
  assert.match(movie({ line: { errorMessage: "qBittorrent is reporting an error" } }).words, /the drive is full/);
  assert.match(said("Found matching series via grab history, but release was matched to series by ID. Automatic import is not possible. See the FAQ for details.").words, /isn't sure what it is\. In Radarr, .* click Import\.$/); // Sonarr's

  assert.match(said("Single episode file contains all episodes in seasons. Review file name or manually import").words, /which episode is which/); // Sonarr's too
  assert.match(said("Caution: Found executable file with extension: '.exe'").words, /don't open it/);
  assert.match(said("Caution: Found potentially dangerous file with extension: .lnk").words, /don't open it/);

  // A season came in as one download, with a few episodes missing and a short clip in it. Then Sonarr has a word for every file.
  const files = ["Sample", "Episode file already imported at 12/25/2026 00:58:07", "Episode file already imported at 12/25/2026 00:58:09"];
  const season = movie({ line: { statusMessages: files.map((text) => ({ title: "a file", messages: [text] })) } });
  assert.match(season.words, /^The rest wasn't in this download, or can't be used\. .*(click Remove|Pick another copy)( on your PC)?\.$/);
  // Your drive was full halfway. Then the rest is fine, so don't throw it away.
  const halfway = ["Episode file already imported at 12/25/2026 02:03:45", "Not enough free space"].map((text) => ({ title: "a file", messages: [text] }));
  assert.match(movie({ line: { statusMessages: halfway } }).words, /^Your drive is full/);

  // Sometimes there's only a title, or one sentence somewhere else.
  assert.equal(movie({ line: { statusMessages: [{ title: "Too cloudy", messages: [] }] } }).words, "Radarr says: Too cloudy");
  const packed = "One or more movies expected in this release were not imported or missing"; // only a .rar in it
  assert.match(movie({ line: { statusMessages: [{ title: packed, messages: [] }] } }).words, /can't use it/);
  const short = "One or more episodes expected in this release were not imported or missing from the release"; // the others can be in
  assert.match(movie({ line: { statusMessages: [{ title: short, messages: [] }] } }).words, /^Episodes are missing in this copy/);
  assert.equal(movie({ line: { errorMessage: "Too windy" } }).words, "Radarr says: Too windy");
  const errorMessage = 'No: http://site.example/get?torrent_pass=abc123&id=7 {"apiKey":"abc123"}';
  assert.equal(movie({ line: { errorMessage } }).words, 'Radarr says: No: http://site.example/get?torrent_pass=...&id=7 {"apiKey":"..."}');
});

test("it's in, and Radarr's last look was before that: what it said then is old news", () => {
  // Word for word from a real Radarr. It asks qBittorrent once a minute, and we ask every five seconds.
  for (const errorMessage of [
    "The download is stalled with no connections",
    "qBittorrent is downloading metadata",
    "qBittorrent cannot resolve magnet link with DHT disabled",
  ]) {
    const { words, state } = movie({ line: { errorMessage } });
    assert.equal(words, "Moving to your library.");
    assert.equal(state, "waiting");
  }
});

test("twelve episodes that all say the same thing say it once", () => {
  const same = { title: "a file", messages: ["Too cloudy"] };
  const lines = Array.from({ length: 12 }, () => ({ downloadId: "SEASON", statusMessages: [same, same, same] }));
  assert.equal(movie({ lines }).words, "Radarr says: Too cloudy");
});

test("a whole season is one download, so it counts once", () => {
  const lines = [{ downloadId: "SEASON" }, { downloadId: "SEASON" }, { downloadId: "SEASON" }, { downloadId: "ONE" }];
  const downloads = new Map([
    ["SEASON", { state: "downloading", size: 100, amount_left: 50, eta: 60 }],
    ["ONE", { state: "stalledDL", size: 100, amount_left: 100, eta: 8_640_000 }],
  ]);
  const { percent, words } = movie({ lines, downloads });
  assert.equal(percent, 25); // half of one and nothing of the other
  assert.match(words, /^Downloading/);
});

test("no answer from qBittorrent: no made-up numbers", () => {
  const { words, percent } = movie({ downloads: null });
  assert.match(words, /^Waiting for qBittorrent to answer/);
  assert.equal(percent, undefined);
});

test("just looked isn't the same as found nothing", () => {
  const looked = (minutes) => movie({ lines: [], looked: ago(minutes) });
  assert.match(looked(0.5).words, /^Looking for/);
  assert.match(looked(20).words, /^No good download found/);
  assert.equal(looked(20).looked, "Last searched 20 minutes ago");
});

test("found, and waiting for its turn: not started, so there's no download to talk about", () => {
  const waits = { line: { downloadId: undefined, status: "delay" } };
  assert.match(movie(waits).words, /^Found a copy/);
  assert.match(movie({ ...waits, health: [{ source: "DownloadClientCheck" }] }).words, /can't reach qBittorrent/); // that comes first
});

test("never looked: that's fine for a new one, and not for an old one", () => {
  const added = (minutes) => movie({ lines: [], added: ago(minutes) }).words;
  assert.match(added(0.5), /^Looking for/);
  assert.equal(added(20), "Radarr hasn't searched for it yet.");
});

test("a season in loose episodes: one that's done still counts, until it's in", () => {
  const line = (downloadId, size = 1000) => ({ downloadId, size, statusMessages: [] });
  const half = { state: "downloading", size: 1000, amount_left: 500, eta: 360 };
  const look = (...lines) => movie({ lines, downloads: new Map([["B", half]]) }).percent;
  assert.equal(look(line("B")), 50);
  assert.equal(look(line("A"), line("B")), 75);
  assert.equal(look(line("A"), line("A"), line("A"), line("B")), 75); // three episodes in one download count once
  assert.equal(look(line("A", undefined), line("B")), 75);
  const noIdea = new Map([["B", { ...half, state: "metaDL", size: -1, amount_left: 0 }]]);
  assert.equal(movie({ lines: [line("A"), line("B")], downloads: noIdea }).percent, 99); // never done while there's still one going
});

// A pretend qBittorrent with one list, and what your page says about the download in it. wait is how many minutes pass first.
async function watch(t, hash) {
  let now = Date.now();
  let list = [];
  t.mock.timers.enable({ apis: ["Date"], now });
  const first = { hash, size: 100, amount_left: 60, progress: 0.4, eta: 360, last_activity: now / 1000 };
  const server = createServer((_, res) => res.end(JSON.stringify(list))).listen(0);
  t.after(() => server.close());
  await once(server, "listening");
  const app = { name: "qBittorrent", type: "qbittorrent", address: `http://localhost:${server.address().port}`, key: "x" };
  return async (change, wait = 0) => {
    t.mock.timers.setTime((now += wait * 60_000));
    list = change ? [{ ...first, ...change }] : [];
    return movie({ line: { downloadId: hash.toUpperCase() }, downloads: await readDownloads(app) });
  };
}

test("qBittorrent doesn't have it anymore: that isn't the same as done, so there's no 100%", async (t) => {
  const look = await watch(t, "lost");
  const gone = ["It's not in qBittorrent anymore.", undefined, "stuck", true];
  const four = ({ words, percent, state, isLost }) => [words, percent, state, isLost];
  assert.equal((await look({ state: "downloading" })).percent, 40);
  for (const wait of [0.1, 0.5, 1]) assert.deepEqual(four(await look(null, wait)), gone);
  assert.notDeepEqual(four(await look(null, 1)), gone, "after two minutes Radarr knows it too");
  assert.equal((await look({ state: "downloading" })).percent, 40);
  assert.equal((await look({ state: "stalledUP", progress: 1, amount_left: 0 })).percent, 100); // and this one is done
});

test("qBittorrent just started, or something is wrong with it: the number stays, and it says what's going on", async (t) => {
  const look = await watch(t, "stopped");
  const seen = [];
  for (const state of ["downloading", "checkingResumeData", "error", "missingFiles"]) {
    const { words, percent, isLost } = await look({ state });
    assert.deepEqual([percent, isLost], [40, undefined], state);
    seen.push(words);
  }
  assert.equal(new Set(seen).size, 4, "each has its own words");
  assert.doesNotMatch(seen.slice(1).join(), /^Downloading|Moving|undefined/);
});
