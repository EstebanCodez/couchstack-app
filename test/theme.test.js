// Light and dark: every page has the button, and you can read everything in both.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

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

const theme = await read("theme.js");
test("you hid the T. rex: he stays away as long as you use the app, and not for one year", () => {
  const visit = (cookie) => {
    const written = [];
    const root = { dataset: {}, toggleAttribute() {} };
    const document = { documentElement: root, querySelector: () => null, addEventListener() {}, get cookie() { return cookie; }, set cookie(line) { written.push(line); } };
    runInNewContext(theme, { document, location: { hostname: "localhost" }, addEventListener() {} });
    return [root.dataset.rex, written.filter((line) => line.startsWith("rex="))];
  };
  assert.deepEqual(visit("theme=dark; rex=off"), ["off", ["rex=off; Max-Age=31536000; Path=/; SameSite=Strict"]]);
  assert.deepEqual(visit("theme=dark"), ["on", []]);
});

test("About doesn't change under your mouse: what comes in late is at the bottom, and the T. rex is on from the start", async () => {
  const page = await read("about.html");
  const late = page.indexOf('<section id="updates" hidden>');
  assert.ok(late > page.indexOf('<section id="pet">') && late > page.indexOf("<h2>Good to know</h2>"));
  assert.match(page, /<input type="checkbox" autocomplete="off" checked> Show the T\. rex/);
});

test("the bar at the top of a phone gets its color on every page that a phone opens", async () => {
  for (const name of ["index", "library", "pair"]) assert.ok((await read(`${name}.html`)).includes('<meta name="theme-color" content="#070a0c">'), name);
});
