// "Getting the details" takes a few minutes. Does it take longer? Then the page says what to do.
import assert from "node:assert/strict";
import { test } from "node:test";
import { describe } from "../server/words.js";

// It has been doing that for this many seconds.
const busy = (seconds) => ({ since: Date.now() / 1000 - seconds });

const words = (download) => describe({
  app: "Radarr",
  item: { monitored: true, isAvailable: true },
  lines: [{ downloadId: "ONE" }],
  downloads: new Map([["ONE", { state: "metaDL", size: -1, last_activity: Date.now() / 1000, ...download }]]),
}).words;

test("nobody answers for half an hour: look at your VPN, then start qBittorrent again", () => {
  assert.match(words(busy(1800)), /^No details yet after 30 minutes\. On your PC, check the VPN page first\. .* File > Exit/);
});

test("the first ten minutes it's only getting the details", () => {
  assert.match(words(busy(300)), /^Getting the details/);
});

test("once it has the details, it's downloading like always", () => {
  assert.match(words({ state: "downloading", ...busy(1800), size: 100, amount_left: 50, eta: 60 }), /^Downloading, 50%/);
});
