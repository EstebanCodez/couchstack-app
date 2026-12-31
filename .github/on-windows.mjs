// What the Windows test uses: a report, some patience, PowerShell, and a way into the window of the app.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";

export const here = path.resolve(import.meta.dirname, "..");
const pictures = path.resolve(import.meta.dirname, "../pictures");
export const program = path.join(process.env.LOCALAPPDATA, "Programs", "couchstack");
mkdirSync(pictures, { recursive: true });

// Every step gets a line in the report. One that fails doesn't stop the rest, so you see everything in one go.
const report = [];
let wrong = 0;
export async function step(what, job) {
  const start = Date.now();
  let line;
  try {
    const more = await job();
    line = `ok     ${what}${more ? `: ${more}` : ""}`;
  } catch (error) {
    wrong++;
    line = `WRONG  ${what}: ${error.message}`;
    wholeScreen(`wrong-${wrong}`);
  }
  report.push(`${line} (${Math.round((Date.now() - start) / 1000)} s)`);
  console.log(report.at(-1));
}

// The report also goes next to the green or red mark on GitHub. That's what the odd line with :: does.
// One of those can hold 4000 letters, so a long report becomes a few of them.
export function finish() {
  const parts = [""];
  for (const line of report) {
    if (parts.at(-1).length + line.length > 3500) parts.push("");
    parts.push(`${parts.pop()}${line}\n`);
  }
  for (const part of parts) {
    const said = part.trim().replaceAll("%", "%25").replaceAll("\r", "").replaceAll("\n", "%0A");
    console.log(`\n::${wrong ? "error" : "notice"} title=On a real Windows::${said}`);
  }
  process.exit(wrong ? 1 : 0);
}
// Something broke in between the steps, or one of them never ends? Then you still get the report.
const giveUp = (error) => {
  wrong++;
  report.push(`WRONG  the test itself: ${error.stack}`);
  finish();
};
process.on("uncaughtException", giveUp);
setTimeout(() => giveUp(new Error("It took more than 20 minutes.")), 20 * 60_000).unref();

export async function until(what, look, seconds = 60) {
  const end = Date.now() + seconds * 1000;
  let last;
  while (Date.now() < end) {
    try {
      const found = await look();
      if (found) return found;
    } catch (error) {
      last = error;
    }
    await wait(500);
  }
  throw new Error(`${what} didn't happen in ${seconds} seconds. ${last?.message ?? ""}`);
}

// Fills in the boxes of one app on the first screen, and presses Connect. Is a box off? Then the quiet button brings it.
export async function connect(app, name, boxes) {
  await app.inPage(`(() => {
    const row = [...document.querySelectorAll("#apps > li")].find((one) => one.querySelector("h3").textContent === "${name}");
    for (const [box, text] of Object.entries(${JSON.stringify(boxes)})) {
      if (row.querySelector("[name=" + box + "]").disabled) row.querySelector(".other").click();
      row.querySelector("[name=" + box + "]").value = text;
    }
    row.querySelector("form button").click();
  })()`);
  await until(`${name} connected`, () => app.inPage(`[...document.querySelectorAll("#apps > li.found h3")].some((one) => one.textContent === "${name}")`));
}

// Types in the search box, like you would.
export const search = (app, words) => app.inPage(`(() => {
  const box = document.querySelector("#box");
  box.value = "${words}";
  box.dispatchEvent(new Event("input", { bubbles: true }));
})()`);

// Runs a command and waits for it. When it fails, the end of what it said goes into the report.
export function run(command, folder = here) {
  const { status, stdout, stderr } = spawnSync(command, { cwd: folder, shell: true, encoding: "utf8", maxBuffer: 1e8 });
  console.log(stdout, stderr);
  if (status !== 0) throw new Error(`${command} stopped with ${status}. ${(stdout + stderr).slice(-1500)}`);
  return stdout;
}

export const powershell = (words) => spawnSync("powershell", ["-NoProfile", "-Command", words], { encoding: "utf8" }).stdout?.trim();
export const wholeScreen = (name) => powershell(`
  Add-Type -AssemblyName System.Windows.Forms, System.Drawing
  $screen = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $picture = New-Object System.Drawing.Bitmap $screen.Width, $screen.Height
  [System.Drawing.Graphics]::FromImage($picture).CopyFromScreen($screen.Location, [System.Drawing.Point]::Empty, $screen.Size)
  $picture.Save("${path.join(pictures, name)}.png")
`);
// Every window that has a name, like "couchstack Setup".
export const windows = () => powershell("(Get-Process | Where-Object MainWindowTitle).MainWindowTitle -join ', '");
export const isRunning = (name = "couchstack.exe") => spawnSync("tasklist", { encoding: "utf8" }).stdout.toLowerCase().includes(name);

// Starts a program and leaves it alone, like a double-click.
export const double = (file, args = []) => new Promise((done, stop) => {
  const started = spawn(file, args, { detached: true, stdio: "ignore", cwd: path.dirname(file) });
  started.once("error", stop).once("spawn", done);
  started.unref();
});

// Looks into the window of the app, through the door that Chromium has for tools.
export async function openApp({ file = path.join(program, "couchstack.exe"), args = [], door = 9333 } = {}) {
  const name = path.basename(file);
  spawnSync("taskkill", ["/IM", name, "/F"]);
  await until("closing the app", () => !isRunning(name));
  await double(file, [...args, `--remote-debugging-port=${door}`]);
  const page = await until("a window with our page", async () => {
    const all = await (await fetch(`http://127.0.0.1:${door}/json`, { signal: AbortSignal.timeout(5000) })).json();
    return all.find((one) => one.type === "page" && one.url.startsWith("http://127.0.0.1"));
  });
  const line = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, stop) => Object.assign(line, { onopen: done, onerror: stop }));
  const waiting = new Map();
  let number = 0;
  line.onmessage = ({ data }) => {
    const { id, result } = JSON.parse(data);
    waiting.get(id)?.(result);
  };
  const send = (method, params) => new Promise((done, stop) => {
    if (line.readyState !== WebSocket.OPEN) return stop(new Error("The app isn't open anymore."));
    waiting.set(++number, done);
    line.send(JSON.stringify({ id: number, method, params }));
  });
  const inPage = async (code) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression: code, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  // A new window is empty for a moment, and an empty page can't go anywhere.
  await until("the page in that window", () => inPage('location.protocol === "http:" && document.readyState === "complete"'));
  return {
    home: new URL(page.url).origin,
    inPage,
    words: () => inPage("document.body.innerText"),
    sees: (words, seconds) => until(`"${words}" on the page`, () => inPage(`document.body.innerText.includes(${JSON.stringify(words)})`), seconds),
    click: (name) => inPage(`[...document.querySelectorAll("button, a")].find((one) => one.textContent.trim() === ${JSON.stringify(name)} && one.offsetParent).click()`),
    goTo: async (place) => {
      await inPage(`location.href = ${JSON.stringify(place)}`);
      await wait(1500);
    },
    async picture(name) {
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      writeFileSync(path.join(pictures, `${name}.png`), data, "base64");
    },
  };
}
