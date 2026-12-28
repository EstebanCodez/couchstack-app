import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";

const read = (name) => readFile(new URL(`../public/${name}`, import.meta.url), "utf8");
const here = ' aria-current="page"';

// Which link is lit up on which page. "Set it all up for me" is a part of Apps.
const pages = {
  index: "index.html", library: "library.html", setup: "setup.html", vpn: "vpn.html", checkup: "checkup.html", phones: "phones.html", fresh: "setup.html", about: "about.html",
};
if (!existsSync(new URL("../public/library.html", import.meta.url))) delete pages.library; // no page, nothing to check

// Eight pages, eight copies of one menu. Change one and forget another, and people can't find their way back.
test("every page has the same menu, in the same order", async () => {
  const menuOf = async (name) => {
    const found = /<nav[^>]*>(.*?)<\/nav>/s.exec(await read(`${name}.html`));
    assert.ok(found, `public/${name}.html has no <nav>`);
    return found[1].replaceAll(here, "");
  };
  const first = await menuOf("index");
  for (const name of Object.keys(pages)) assert.equal(await menuOf(name), first, `the menu in public/${name}.html isn't the one from index.html`);
});

test("the menu says where you are", async () => {
  for (const [name, place] of Object.entries(pages)) {
    const page = await read(`${name}.html`);
    assert.equal(page.split(here).length, 2, `public/${name}.html has to light up one link`);
    assert.ok(page.includes(`<a href="${place}"${here}>`), `public/${name}.html has to light up ${place}`);
  }
});

test("a newer version shows on every page", async () => {
  for (const name of ["page", "library", "setup", "vpn", "checkup", "phones", "fresh"]) {
    if (name === "library" && !pages.library) continue;
    assert.ok((await read(`${name}.js`)).includes('import "./newer.js";'), `public/${name}.js needs import "./newer.js"`);
  }
  assert.ok((await read("about.html")).includes('src="newer.js"'), "public/about.html needs newer.js"); // it has no script of its own
});
