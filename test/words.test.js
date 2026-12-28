import test from "node:test";
import assert from "node:assert/strict";
import { describe } from "../server/words.js";

const ago = (minutes) => new Date(Date.now() - minutes * 60_000).toISOString();

// A film with one download. Change what's different about it.
const film = ({ line, download, ...extra }) =>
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
  assert.equal(film({ download: {} }).words, "Downloading, 40%. About 6 minutes left.");
  assert.equal(film({ download: { eta: 60 } }).words, "Downloading, 40%. About 1 minute left.");
  assert.equal(film({ download: { eta: 20 } }).words, "Downloading, 40%. About a minute left.");
  assert.equal(film({ download: { eta: 3 * 3600 } }).words, "Downloading, 40%. About 3 hours left.");
  assert.equal(film({ download: { eta: 3 * 86_400 } }).words, "Downloading, 40%. About 3 days left.");
  assert.equal(film({ download: { eta: 8_640_000 } }).words, "Downloading, 40%."); // it has no idea
  assert.match(film({ download: { size: 1000, amount_left: 1 } }).words, /^Downloading, 99%/); // 100% means it's in
});

test("a few episodes at once: the time is for the slowest one", () => {
  const words = (...times) => {
    const downloads = new Map(times.map((eta, i) => [`D${i}`, { state: "downloading", size: 100, amount_left: 60, eta }]));
    return film({ lines: times.map((_, i) => ({ downloadId: `D${i}` })), downloads }).words;
  };
  assert.equal(words(60, 2400), "Downloading, 40%. About 40 minutes left.");
  assert.equal(words(60, 8_640_000), "Downloading, 40%."); // no idea about one of them is no idea at all
});

test("nobody sent a piece for days: say so, and how to get another copy", () => {
  const quiet = (state, days) => film({ download: { state, last_activity: Date.now() / 1000 - days * 86_400 } }).words;
  for (const state of ["stalledDL", "metaDL"]) {
    assert.match(quiet(state, 3), /^Nobody has sent a piece of this for 3 days\. Was your PC or your VPN off\? .* in Radarr .* Blocklist and Search, then click Remove\.$/);
    assert.doesNotMatch(quiet(state, 0.5), /^Nobody/);
  }
  assert.match(quiet("queuedDL", 3), /^Waiting for its turn/); // that one hasn't started
  assert.match(quiet("stoppedDL", 3), /^Paused in qBittorrent/); // and you stopped this one yourself
});

test("while it's looking, it says so. After that you see when it looked", () => {
  const looked = (extra) => film({ lines: [], looked: ago(180), ...extra });
  assert.equal(looked({ searching: true }).words, "Looking for it now."); // a search can take two minutes
  assert.equal(looked({}).looked, "Looked everywhere 3 hours ago");
  assert.equal(looked({ looked: ago(1) }).words, "Looking for it now."); // what it found can take a minute to show up
});

test("qBittorrent's words become ours", () => {
  assert.match(film({ download: { state: "stalledDL" } }).words, /^Waiting for somebody/);
  assert.match(film({ download: { state: "metaDL", size: -1 } }).words, /^Getting the details/);
  assert.match(film({ download: { state: "stoppedDL" } }).words, /^Paused in qBittorrent/);
});

test("Radarr's words become ours", () => {
  const said = (text) => film({ line: { statusMessages: [{ title: "a file", messages: [] }, { title: "b", messages: [text] }] } });
  assert.match(said("No files found are eligible for import in /downloads/x").words, /^This copy is in, but Radarr found no video in it that it can use\. .* in Radarr .* click Remove\.$/);
  assert.match(said("Not enough free space. Needed 4 GB").words, /^Your drive is full/);
  assert.equal(said("The moon is in the way").words, "Radarr says: The moon is in the way"); // a new one
  assert.match(film({ line: { errorMessage: "qBittorrent is reporting an error" } }).words, /the drive is full/);
  assert.match(said("Found matching series via grab history, but release was matched to series by ID. Automatic import is not possible. See the FAQ for details.").words, /isn't sure what it is\. In Radarr, .* click Import\.$/); // Sonarr's

  assert.match(said("Single episode file contains all episodes in seasons. Review file name or manually import").words, /which episode is which/); // Sonarr's too
  assert.match(said("Caution: Found executable file with extension: '.exe'").words, /don't open it/);
  assert.match(said("Caution: Found potentially dangerous file with extension: .lnk").words, /don't open it/);

  // A season came in as one download, with a few episodes missing and a short clip in it. Then Sonarr has a word for every file.
  const files = ["Sample", "Episode file already imported at 12/25/2026 00:58:07", "Episode file already imported at 12/25/2026 00:58:09"];
  const season = film({ line: { statusMessages: files.map((text) => ({ title: "a file", messages: [text] })) } });
  assert.match(season.words, /^The rest wasn't in this download, or it's no good\. .* in Radarr .* Blocklist and Search, then click Remove\.$/);
  // Your drive was full halfway. Then the rest is fine, so don't throw it away.
  const halfway = ["Episode file already imported at 12/25/2026 02:03:45", "Not enough free space"].map((text) => ({ title: "a file", messages: [text] }));
  assert.match(film({ line: { statusMessages: halfway } }).words, /^Your drive is full/);

  // Sometimes there's only a title, or one sentence somewhere else.
  assert.equal(film({ line: { statusMessages: [{ title: "Too cloudy", messages: [] }] } }).words, "Radarr says: Too cloudy");
  const packed = "One or more movies expected in this release were not imported or missing"; // only a .rar in it
  assert.match(film({ line: { statusMessages: [{ title: packed, messages: [] }] } }).words, /found no video in it that it can use/);
  const short = "One or more episodes expected in this release were not imported or missing from the release"; // the others can be in
  assert.match(film({ line: { statusMessages: [{ title: short, messages: [] }] } }).words, /^Episodes are missing in this copy/);
  assert.equal(film({ line: { errorMessage: "Too windy" } }).words, "Radarr says: Too windy");
});

test("it's in, and Radarr's last look was before that: what it said then is old news", () => {
  // Word for word from a real Radarr. It asks qBittorrent once a minute, and we ask every five seconds.
  for (const errorMessage of [
    "The download is stalled with no connections",
    "qBittorrent is downloading metadata",
    "qBittorrent cannot resolve magnet link with DHT disabled",
  ]) {
    const { words, state } = film({ line: { errorMessage } });
    assert.equal(words, "Moving to your library.");
    assert.equal(state, "waiting");
  }
});

test("twelve episodes that all say the same thing say it once", () => {
  const same = { title: "a file", messages: ["Too cloudy"] };
  const lines = Array.from({ length: 12 }, () => ({ downloadId: "SEASON", statusMessages: [same, same, same] }));
  assert.equal(film({ lines }).words, "Radarr says: Too cloudy");
});

test("a whole season is one download, so it counts once", () => {
  const lines = [{ downloadId: "SEASON" }, { downloadId: "SEASON" }, { downloadId: "SEASON" }, { downloadId: "ONE" }];
  const downloads = new Map([
    ["SEASON", { state: "downloading", size: 100, amount_left: 50, eta: 60 }],
    ["ONE", { state: "stalledDL", size: 100, amount_left: 100, eta: 8_640_000 }],
  ]);
  const { percent, words } = film({ lines, downloads });
  assert.equal(percent, 25); // half of one and nothing of the other
  assert.match(words, /^Downloading/);
});

test("no answer from qBittorrent: no made-up numbers", () => {
  const { words, percent } = film({ downloads: null });
  assert.match(words, /isn't telling me how far it is/);
  assert.equal(percent, undefined);
});

test("just looked isn't the same as found nothing", () => {
  const looked = (minutes) => film({ lines: [], looked: ago(minutes) });
  assert.equal(looked(0.5).words, "Looking for it now.");
  assert.match(looked(20).words, /^No good copy yet/);
  assert.equal(looked(20).looked, "Looked everywhere 20 minutes ago");
});

test("found, and waiting for its turn: not started, so there's no download to talk about", () => {
  const waits = { line: { downloadId: undefined, status: "delay" } };
  assert.match(film(waits).words, /^Radarr found one/);
  assert.match(film({ ...waits, health: [{ source: "DownloadClientCheck" }] }).words, /can't reach qBittorrent/); // that comes first
});

test("never looked: that's fine for a new one, and not for an old one", () => {
  const added = (minutes) => film({ lines: [], added: ago(minutes) }).words;
  assert.equal(added(0.5), "Looking for it now.");
  assert.equal(added(20), "Radarr hasn't searched for it yet. It does pick up new copies by itself.");
});
