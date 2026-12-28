// Light and dark: every page has the button, and you can read everything in both.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";

const folder = new URL("../public/", import.meta.url);
const read = (name) => readFile(new URL(name, folder), "utf8");

test("every page knows light or dark before it draws, and has the button", async () => {
  for (const name of (await readdir(folder)).filter((one) => one.endsWith(".html"))) {
    const page = await read(name);
    const script = page.indexOf('<script src="theme.js"></script>'); // with type="module" it would come too late
    assert.ok(script > 0 && script < page.indexOf("style.css"), `public/${name} needs theme.js above style.css`);
    assert.ok(page.includes('<button id="theme"></button>'), `public/${name} has no button for light and dark`);
  }
});

// How bright is a color? This is the sum that the web's own rules use. The eye sees green best, and blue least.
function light(color) {
  const [r, g, b] = color.match(/[0-9a-f]{2}/g).map((two) => parseInt(two, 16) / 255).map((one) => (one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(one, other) {
  const [high, low] = [light(one), light(other)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

test("you can read every color, in light and in dark", async () => {
  const css = await read("style.css");
  const colorsOf = (start) => Object.fromEntries([...css.slice(css.indexOf(start)).split("}")[0].matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(([, name, color]) => [name, color]));
  const dark = colorsOf(":root {");
  const lights = colorsOf(':root[data-theme="light"]');
  assert.deepEqual(Object.keys(lights), Object.keys(dark), "light and dark need the same names");
  for (const [theme, all] of Object.entries({ dark, light: lights })) {
    const pairs = ["text", "soft", "lamp", "off", "wait", "done"].flatMap((name) => [[name, "back"], [name, "panel"]]);
    for (const [letters, below] of [...pairs, ["on-lamp", "lamp"], ["on-lit", "lit"]]) {
      const found = contrast(all[letters], all[below]);
      assert.ok(found >= 4.5, `${theme}: --${letters} on --${below} is ${found.toFixed(1)}, and it has to be 4.5 or more`);
    }
    assert.ok(contrast(all.edge, all.panel) >= 3, `${theme}: you can't see the edge of a box`);
  }
});
