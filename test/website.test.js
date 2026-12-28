import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";

const read = (name) => readFile(new URL(`../${name}`, import.meta.url), "utf8");

// The button is the whole point of the website, and one wrong letter breaks it.
test("the Install button points at your own setup file", async () => {
  const about = JSON.parse(await read("package.json"));
  const page = await read("website/index.html");
  const repo = about.repository.replace("github:", "");
  const file = about.build.nsis.artifactName.replace("${ext}", "exe");
  assert.match(file, /^[\w.-]+$/, `In package.json, artifactName makes "${file}". GitHub gives a file with a space or an odd letter another name, and then the button leads nowhere.`);
  const right = `https://github.com/${repo}/releases/latest/download/${file}`;
  assert.ok(page.includes(`href="${right}"`), `In website/index.html, the button has to go to ${right}. That comes from "repository" in your package.json.`);
  assert.ok(page.includes(`href="https://github.com/${repo}"`), `In website/index.html, "The code" has to go to https://github.com/${repo}`);
  // "Tell me here" too. Whoever clicks that one is stuck already.
  for (const [address, place] of page.matchAll(/https:\/\/github\.com\/([^"]+)\/issues/g)) {
    assert.equal(place, repo, `In website/index.html, ${address} has to be https://github.com/${repo}/issues`);
  }
  assert.ok((await read(".github/workflows/release.yml")).includes(`dist/${file}`), `release.yml has to put dist/${file} in the release`);
});

test("everything the website needs is in its own folder", async () => {
  const page = await read("website/index.html");
  const files = [...page.matchAll(/(?:src|srcset|href)="([^"#:]+)"/g)].map((found) => found[1]);
  assert.ok(files.length > 0);
  for (const file of files) await access(new URL(`../website/${file}`, import.meta.url));
});

// Two names for one app, and somebody who pins your icon gets a second one next to it.
test("Windows hears the same name from your setup file and from your app", async () => {
  const { appId } = JSON.parse(await read("package.json")).build;
  const line = `app.setAppUserModelId("${appId}")`;
  assert.ok((await read("desktop/main.js")).includes(line), `In desktop/main.js it has to say ${line}. That comes from "appId" in your package.json.`);
});
