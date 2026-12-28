import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import http from "node:http";
import { watchReleases } from "../server/newer.js";

// An address with the answer already in it. fetch reads it without going anywhere.
const says = (answer) => `data:application/json,${JSON.stringify(answer)}`;

test("a newer version gets offered", async () => {
  const newer = watchReleases(says({ tag_name: "v0.2.0" }), "0.1.0");
  const { version, link } = await newer();
  assert.equal(version, "0.2.0");
  assert.match(link, /^https:\/\/github\.com\/.+\/releases\/latest$/);
});

test("the same one or an older one doesn't", async () => {
  assert.deepEqual(await watchReleases(says({ tag_name: "v0.2.0" }), "0.2.0")(), {});
  assert.deepEqual(await watchReleases(says({ tag_name: "v0.1.9" }), "0.2.0")(), {});
});

test("0.10.0 is newer than 0.9.0", async () => {
  assert.equal((await watchReleases(says({ tag_name: "v0.10.0" }), "0.9.0")()).version, "0.10.0");
  assert.deepEqual(await watchReleases(says({ tag_name: "v0.9.0" }), "0.10.0")(), {});
});

test("somebody with a test version hears about the real one, and not the other way around", async () => {
  assert.equal((await watchReleases(says({ tag_name: "v0.2.0" }), "0.2.0-beta.1")()).version, "0.2.0");
  assert.equal((await watchReleases(says({ tag_name: "v0.2.0-beta.2" }), "0.2.0-beta.1")()).version, "0.2.0-beta.2");
  assert.deepEqual(await watchReleases(says({ tag_name: "v0.2.0-beta.1" }), "0.2.0")(), {});
});

test("your page can ask all day, and GitHub gets one question", async (t) => {
  let asked = 0;
  let busy = false;
  const github = http.createServer((req, res) => {
    if (busy) return res.writeHead(403).end('{"message":"API rate limit exceeded"}');
    res.end(JSON.stringify({ tag_name: `v0.${++asked}.0` }));
  }).listen(0);
  await once(github, "listening");
  t.after(() => github.close());
  const newer = watchReleases(`http://127.0.0.1:${github.address().port}`, "0.0.1");
  assert.equal((await newer()).version, "0.1.0");
  assert.equal((await newer()).version, "0.1.0");
  assert.equal(asked, 1);

  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 25 * 60 * 60 * 1000 }); // a day later
  busy = true; // too many questions from this address, says GitHub
  assert.equal((await newer()).version, "0.1.0", "it keeps what it knew");
  busy = false;
  assert.equal((await newer()).version, "0.2.0");
});

test("no release yet, no internet and nobody to ask are all fine", async () => {
  assert.deepEqual(await watchReleases(says({ message: "Not Found" }), "0.1.0")(), {});
  assert.deepEqual(await watchReleases("http://127.0.0.1:9/", "0.1.0")(), {});
  assert.deepEqual(await watchReleases(null, "0.1.0")(), {});
});

// Nothing connected yet? Then your app opens with "Your apps". Maybe connecting is what's broken, and the newer version repairs it.
test("both pages your app can open with tell you about it", async () => {
  const read = (name) => readFile(new URL(`../public/${name}`, import.meta.url), "utf8");
  for (const [page, code] of [["index.html", "page.js"], ["setup.html", "setup.js"]]) {
    assert.ok((await read(page)).includes('<a id="newer"'), `public/${page} needs the link with id="newer"`);
    assert.ok((await read(code)).includes('import "./newer.js";'), `public/${code} needs import "./newer.js"`);
  }
});
