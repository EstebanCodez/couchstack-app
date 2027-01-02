// "Set it all up", on a Windows computer that has none of the five apps. It presses the button in the window
// of the finished app, and looks at what's there afterwards. It downloads no movies.
// GitHub runs this, see workflows/empty-pc.yml.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { promisify } from "node:util";
import { finish, here, isRunning, openApp, powershell, program as installed, run, step, until, wholeScreen, windows } from "./on-windows.mjs";

const start = promisify(execFile); // starts a program and waits until it's done
const data = process.env.ProgramData;
const username = "sam";
const password = "only-for-this-test";
const movies = "M:\\data";
const program = path.join(installed, "couchstack.exe");

// 1. A computer like somebody has at home.
await step("a drive for the movies", async () => {
  // C: is almost full on GitHub's computer, and our app keeps 20 GB free for Windows. So there's a pretend drive of 600 GB:
  // one file on C: that only grows when you put something in it.
  const file = "C:\\movies.vhdx";
  const lines = [`create vdisk file=${file} maximum=600000 type=expandable`, `select vdisk file=${file}`, "attach vdisk", "create partition primary", "format fs=ntfs quick", "assign letter=M"];
  const list = path.join(os.tmpdir(), "drive.txt");
  writeFileSync(list, lines.join("\r\n"));
  run(`diskpart /s "${list}"`, os.tmpdir());
  // On a Windows for servers, a new drive is stricter than on yours: a program can't touch the files of another one.
  // Then Radarr has to copy a movie. This makes it like a drive at home. S-1-5-11 is everybody who's signed in.
  run('icacls M:\\ /grant "*S-1-5-11:(OI)(CI)M"', os.tmpdir());
});
await step("winget, and a yes to the question from Windows", async () => {
  // Nobody can click Yes here, so Windows says it by itself. And on GitHub's Windows 11, winget is there but still switched off.
  const isThere = () => powershell("[bool](Get-Command winget -ErrorAction SilentlyContinue)") === "True";
  if (!isThere()) powershell("Add-AppxPackage -RegisterByFamilyName -MainPackage Microsoft.DesktopAppInstaller_8wekyb3d8bbwe; Start-Sleep 5");
  powershell("Set-ItemProperty HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System ConsentPromptBehaviorAdmin 0");
  assert.ok(isThere(), "there's no winget");
  return powershell("winget --version");
});
await step("making the setup file, and installing the app with it", async () => {
  run("npm ci");
  run("npx electron-builder --win --x64 --publish never");
  run('start /wait "" dist\\couchstack-setup.exe /S'); // quietly. Windows only shows messages from a program that's in its Start menu
  assert.ok(existsSync(program), program);
});

// 2. The button.
let app;
const title = () => app.inPage('document.querySelector("#title").textContent');
const lines = () => app.inPage(`[...document.querySelectorAll("#steps li")].map(({ className, children: [name, words] }) =>
  \`\${name.textContent}: \${{ on: "done", off: "problem" }[className] ?? className}. \${words.textContent}\`.trim())`);
const isOver = async () => /your turn$|and connected$|isn't finished yet$/.test(await title());
const yourTurn = "Now it's your turn"; // the first time
const allDone = "All five apps are installed and connected"; // and later on, when there's a menu
// Every message that Windows has shown. It keeps them in a file, for the list next to the clock.
function messages(about = "Couchstack") {
  const from = path.join(process.env.LOCALAPPDATA, "Microsoft/Windows/Notifications");
  const to = mkdtempSync(path.join(os.tmpdir(), "messages-"));
  const name = "wpndatabase.db"; // Windows is still writing in it, so look in a copy
  for (const end of ["", "-wal", "-shm"]) if (existsSync(path.join(from, name + end))) copyFileSync(path.join(from, name + end), path.join(to, name + end));
  const book = new DatabaseSync(path.join(to, name));
  const all = book.prepare("SELECT Payload FROM Notification").all().map(({ Payload }) => Buffer.from(Payload ?? "").toString("utf8"));
  book.close();
  return all.filter((one) => one.includes(about)).map((one) => [...one.matchAll(/<text[^>]*>([^<]*)/g)].map(([, words]) => words).join(" / "));
}
const makeWindow = (size) => powershell(`
  Add-Type -Namespace Real -Name Window -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr one, int how);'
  Get-Process couchstack | Where-Object MainWindowHandle -ne 0 | ForEach-Object { [void][Real.Window]::ShowWindow($_.MainWindowHandle, ${size === "small" ? 6 : 9}) }`);
const tabs = () => app.inPage('[...document.querySelectorAll("nav a")].filter((one) => one.checkVisibility()).length');
await step("the first screen is setup, and nothing else", async () => {
  app = await openApp({ file: program });
  await app.sees("Welcome to Couchstack");
  await app.sees("Create a name and password for the apps");
  assert.equal(await tabs(), 0, "no menu until setup is over");
  await app.picture("empty-1-the-form");
  return app.inPage('[...document.querySelectorAll("#drives label")].map((one) => one.textContent).join(", ")');
});
await step("one press, and a few minutes", async () => {
  const drive = await app.inPage(`(() => {
    const form = document.querySelector("#fresh");
    form.name.value = ${JSON.stringify(username)};
    form.password.value = ${JSON.stringify(password)};
    form.querySelector("[type=checkbox][required]").click();
    form.querySelector("button").click();
    return form.drive.value;
  })()`);
  assert.equal(drive, "M:", "it picks the drive with the most room");
  const began = Date.now();
  const said = [];
  let isAway = false;
  await until("the end", async () => {
    const now = (await lines()).filter((one) => /: (busy|problem)/.test(one)).join(" ") || (await title());
    if (!said.at(-1)?.endsWith(now)) said.push(`${Math.round((Date.now() - began) / 1000)} s: ${now}`);
    if (/Installing the apps: busy. 2 /.test(now) && !isAway) {
      await app.picture("empty-2-busy");
      makeWindow("small"); // you do something else in the meantime, so Windows has to tell you when it's done
      isAway = true;
    }
    return isOver();
  }, 900);
  const { list, all } = await until("the message", () => {
    const all = messages();
    const list = all.filter((one) => one.includes("installed and connected"));
    return list.length && { list, all };
  }, 20).catch((error) => ({ list: [error.message], all: messages() }));
  said.push(`Windows said: ${list} (of ${all.length})`);
  makeWindow("normal");
  await app.inPage("new Promise(requestAnimationFrame)"); // a small window doesn't draw anything
  await app.picture("empty-3-the-end");
  wholeScreen("empty-4-the-whole-screen");
  if ((await title()) !== yourTurn) throw new Error([...said, ...(await lines()), diary()].join("\n"));
  return said.join("\n");
});

await step("you close Couchstack before your own steps are done: it opens on the same list", async () => {
  const checkup = 'fetch("/api/checkup", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })';
  const took = await app.inPage(`(async () => { const began = performance.now(); await (await ${checkup}).json(); return Math.round(performance.now() - began); })()`);
  // Another door for the tools: a program that the old one started can still hold the first one.
  app = await openApp({ file: program, door: 9334 }).catch((error) => {
    const log = powershell('Get-Content "$env:APPDATA\\couchstack\\logs\\couchstack.log" -Tail 12');
    const doors = powershell('Get-NetTCPConnection -LocalPort 9333, 9334 -ErrorAction SilentlyContinue | ForEach-Object { "$($_.LocalPort) $($_.State) $($_.OwningProcess)" }');
    throw new Error([error.message, windows(), doors, log].join("\n"));
  });
  const began = Date.now();
  await until("the same list", async () => (await title()) === yourTurn);
  const wait = Date.now() - began;
  assert.equal(await app.inPage('document.querySelector("#five").className'), "done");
  await app.picture("empty-3a-open-again");
  const asked = await app.inPage('performance.getEntriesByType("resource").filter((one) => one.name.includes("/api/")).map((one) => `${new URL(one.name).pathname} ${Math.round(one.startTime)} to ${Math.round(one.responseEnd)}`).join(", ")');
  return `it's back in ${wait} ms. The check-up takes ${took} ms. ${asked}. ${await app.inPage('document.querySelector("#bar p").textContent')}`;
});
await step("what's left has a card each, and after those it's the whole app", async () => {
  await app.inPage('document.querySelector("[data-card=vpn] a").click()'); // no button while it's still installing
  await app.sees("Turn on Proton VPN");
  await app.picture("empty-3b-the-vpn-page");
  assert.equal(await tabs(), 0, "still no menu on the VPN page");
  await app.click("Back");
  await until("the cards", async () => (await title()) === yourTurn && (await app.inPage('Boolean(document.querySelector("#left .here, #left .coming"))')));
  const cards = await app.inPage('[...document.querySelectorAll("#left li")].filter((one) => one.checkVisibility()).map((one) => one.className.trim() + one.querySelector("h3").textContent)');
  assert.match(cards.join(), /^doneAll five apps installed and connected,(hereConnect your VPN|comingInstalling Proton VPN),Add the sites you want to search$/); // it can still be busy
  await app.goTo("/library.html");
  await until("setup again", async () => (await title()) === yourTurn);
  await app.click("Skip this for now");
  await until("the menu", async () => (await tabs()) === 7);
  return cards.join(", ");
});

// What Radarr, Sonarr, Prowlarr and Windows wrote down about it. Without this, nobody finds out later why one of them stopped.
function diary() {
  return powershell(`
    foreach ($name in "Radarr", "Sonarr", "Prowlarr") {
      "--- $name $((Get-Service $name -ErrorAction SilentlyContinue).Status)"
      Select-String -Path "$env:ProgramData\\$name\\logs\\$name.txt" -Pattern "Error|Fatal|Warn|stop" -Context 0, 4 -ErrorAction SilentlyContinue | Select-Object -Last 3 | ForEach-Object { "$_".Trim() }
    }
    "--- Windows"
    Get-WinEvent -FilterHashtable @{ LogName = "System", "Application"; StartTime = (Get-Date).AddMinutes(-20) } |
      Where-Object { $_.Message -match "Radarr|Sonarr|Prowlarr" -and $_.LevelDisplayName -ne "Information" -or $_.ProviderName -match "RestartManager" } |
      Select-Object -First 8 | ForEach-Object { "$($_.TimeCreated.ToString("HH:mm:ss")) $($_.ProviderName) $($_.Id) $(($_.Message -split "\n")[0])" }
  `).slice(0, 3000);
}

// 3. Look in the apps themselves.
const doors = { Radarr: 7878, Sonarr: 8989, Prowlarr: 9696, Jellyfin: 8096 };
const keyOf = (name) => readFileSync(path.join(data, name, "config.xml"), "utf8").match(/<ApiKey>(.*)<\/ApiKey>/)[1];
let pass; // what Jellyfin gives you when you sign in
async function ask(name, question, send) {
  const words = `MediaBrowser Client="test", Device="PC", DeviceId="test", Version="1"${pass ? `, Token="${pass}"` : ""}`;
  const reply = await fetch(`http://127.0.0.1:${doors[name]}${question}`, {
    method: send ? "POST" : "GET",
    headers: { "Content-Type": "application/json", ...(name === "Jellyfin" ? { Authorization: words } : { "X-Api-Key": keyOf(name) }) },
    body: send && JSON.stringify(send),
  });
  const text = await reply.text();
  if (!reply.ok) throw new Error(`${name} says ${reply.status} to ${question}: ${text.slice(0, 300)}`);
  return text && JSON.parse(text);
}
await step("Radarr and Sonarr know their folder, and each has a login", async () => {
  const versions = [];
  for (const [name, folder] of [["Radarr", "movies"], ["Sonarr", "tv"]]) {
    assert.deepEqual((await ask(name, "/api/v3/rootfolder")).map((one) => one.path), [`${movies}\\media\\${folder}`]);
    const settings = await ask(name, "/api/v3/config/host");
    assert.deepEqual([settings.authenticationMethod, settings.authenticationRequired, settings.username], ["forms", "enabled", username]);
    versions.push(`${name} ${(await ask(name, "/api/v3/system/status")).version}`);
  }
  return versions.join(", ");
});
await step("you can sign in to Prowlarr, with the name and password you made up", async () => {
  const knock = (word) => fetch("http://127.0.0.1:9696/login?returnUrl=/", { method: "POST", redirect: "manual", body: new URLSearchParams({ username, password: word }) });
  const [right, wrong] = [await knock(password), await knock("something else")].map((one) => one.headers.get("location"));
  assert.ok(!/loginFailed/.test(right), `it goes to ${right}`);
  assert.ok(/loginFailed/.test(wrong), `with a wrong password it goes to ${wrong}`);
});
await step("Jellyfin lets you in too, and has both libraries", async () => {
  pass = (await ask("Jellyfin", "/Users/AuthenticateByName", { Username: username, Pw: password })).AccessToken;
  return (await ask("Jellyfin", "/Library/VirtualFolders")).map((one) => `${one.Name}: ${one.Locations}`).sort().join(", ");
});
let Cookie; // how qBittorrent remembers you
const askDownloader = async (question) => (await fetch(`http://127.0.0.1:8080/api/v2${question}`, { headers: { Cookie } })).json();
await step("qBittorrent can't download anything yet, and later three dead downloads don't hold up the rest", async () => {
  const signedIn = await fetch("http://127.0.0.1:8080/api/v2/auth/login", { method: "POST", body: new URLSearchParams({ username, password }) });
  Cookie = signedIn.headers.getSetCookie()[0].split(";")[0];
  const settings = await askDownloader("/app/preferences");
  assert.equal(settings.current_network_interface, "not-picked-yet");
  assert.equal(settings.save_path, `${movies}\\downloads`);
  assert.equal(settings.queueing_enabled, false);
});
await step("your own cable is never on the list of VPNs, also when Windows has a Chinese name for it", async () => {
  const offered = () => app.inPage('fetch("/api/vpn").then((reply) => reply.json()).then(({ cards }) => cards.map((one) => one.name))');
  assert.deepEqual(await offered(), []);
  const name = "[string][char]0x4EE5 + [char]0x592A + [char]0x7F51"; // what a Chinese Windows calls it
  powershell(`Get-NetAdapter | Where-Object Status -eq Up | ForEach-Object { Rename-NetAdapter -Name $_.Name -NewName (${name} + $_.ifIndex) }`);
  const cards = await askDownloader("/app/networkInterfaceList");
  assert.ok(cards.some((one) => one.name.startsWith("\u4ee5\u592a\u7f51")), JSON.stringify(cards));
  assert.deepEqual(await offered(), []);
  return cards.map((one) => `${one.value} = ${one.name}`).join(", ");
});
await step("only Jellyfin's door is open to the rest of the network, because a TV needs that one", async () => {
  const doors = powershell('Get-NetTCPConnection -State Listen | Where-Object LocalPort -in 7878, 8989, 9696, 8080, 8096 | ForEach-Object { "$($_.LocalAddress):$($_.LocalPort)" }').split(/\r?\n/);
  const inside = [7878, 8080, 8989, 9696].map((door) => `127.0.0.1:${door}`);
  assert.deepEqual(doors.filter((one) => !one.endsWith(":8096")).sort(), inside);
  return doors.join(", ");
});
await step("windows and questions on the screen", async () => {
  const rules = powershell(`Get-NetFirewallRule | Where-Object DisplayName -match "sonarr" | ForEach-Object { "$($_.DisplayName) $($_.Action)" }`);
  assert.equal(rules, "", "Windows asked something about Sonarr's door");
  return windows();
});

await step("Proton VPN came along, and it says so when it's the only thing you're waiting for", async () => {
  const file = `${process.env.ProgramFiles}\\Proton\\VPN\\ProtonVPN.Launcher.exe`;
  const began = Date.now(); // the five didn't wait for it, so it can still be busy
  await until("its installer", async () => existsSync(file) && !(await app.inPage('fetch("/api/vpn").then((reply) => reply.json())')).isComing, 600);
  const took = `${Math.round((Date.now() - began) / 1000)} s more.`;
  assert.ok(existsSync(file), powershell('Get-ChildItem "$env:ProgramFiles\\Proton" -Recurse -Depth 2 | Select-Object -First 20 -ExpandProperty FullName'));
  const { vpn } = await app.inPage('fetch("/api/fresh").then((reply) => reply.json())');
  assert.equal(vpn, "Proton VPN");
  const itself = isRunning("protonvpn.client.exe") ? "It opened by itself." : "It didn't open by itself.";
  const names = powershell('(Get-ItemProperty HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\* -ErrorAction SilentlyContinue | Where-Object DisplayName -match VPN).DisplayName -join ", "');
  await app.goTo("/vpn.html");
  await app.sees("Proton VPN installed");
  await app.sees("Open Proton VPN");
  await app.picture("empty-6-proton-installed");
  return `${took} ${itself} In Settings > Apps: ${names}. Windows said: ${messages().join(", ")}`;
});

const post = (question, send = {}) => app.inPage(`fetch("${question}", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: ${JSON.stringify(JSON.stringify(send))},
}).then((reply) => reply.json())`);
await step("the check-up has two things left, and those are yours", async () => {
  const left = (await post("/api/checkup")).filter((one) => one.status !== "ok");
  assert.deepEqual(left.map((one) => one.id).sort(), ["sites", "vpn"], JSON.stringify(left));
  return left.map((one) => one.wrong).join(" ");
});

await step("a new Windows falls asleep by itself, and the check-up has a button for that", async () => {
  run("powercfg /change standby-timeout-ac 5", os.tmpdir()); // GitHub's computer never sleeps, so make it like one at home
  const found = (await post("/api/checkup")).find((one) => one.id === "awake");
  assert.equal(found.wrong, "This PC falls asleep after 5 minutes.", JSON.stringify(found));
  assert.equal((await post("/api/fix", { id: "awake" })).status, "ok");
  return powershell("powercfg /query SCHEME_CURRENT SUB_SLEEP STANDBYIDLE").split(/\r?\n/).slice(-2).map((line) => line.trim()).join(", ");
});

// 4. Use it.
// It's on top or in the list while it comes in. Once it's ready, it leaves that page, and then it's in the Library.
const rowOf = (name) => app.inPage(`[...document.querySelectorAll("#going, #asked li")].find((one) => one.innerText.includes("${name}"))?.innerText.replace(/\\s+/g, " ") ?? ""`);
await step("a movie from the library folder to Ready", async () => {
  await app.goTo("/");
  const added = await until("the movie on the list", async () => {
    // Radarr looks every movie up on the internet, and that can go wrong. So try again until it's there.
    if (!(await rowOf("Night of the Living Dead"))) await post("/api/add", { kind: "movie", number: 10331 });
    return rowOf("Night of the Living Dead");
  }, 120);
  await app.goTo("/library.html"); // on Search you'd see it yourself, and then Windows says nothing
  // Eleven minutes of colored bars and a beep. Jellyfin brings the program that makes them.
  const folder = `${movies}\\downloads\\Night of the Living Dead (1968) 480p`;
  mkdirSync(folder, { recursive: true });
  const bars = "-f lavfi -i testsrc=duration=660:size=320x240:rate=1 -f lavfi -i sine=duration=660 -pix_fmt yuv420p".split(" ");
  await start(`${process.env.ProgramFiles}\\Jellyfin\\Server\\ffmpeg.exe`, [...bars, path.join(folder, "Night of the Living Dead (1968) 480p.mkv")]);
  await ask("Radarr", "/api/v3/command", { name: "DownloadedMoviesScan", path: folder, importMode: "Copy" });
  const began = Date.now();
  const age = () => `${Math.round((Date.now() - began) / 1000)} s`;
  const said = []; // what the page says, and since when
  await until("Ready", async () => {
    const { asked } = await app.inPage('fetch("/api/status").then((reply) => reply.json())');
    const { state, words } = asked.find((one) => one.title === "Night of the Living Dead") ?? {};
    if (!said.at(-1)?.endsWith(`${state} ${words}`)) said.push(`${age()} ${state} ${words}`);
    return state === "ready";
  }, 240).catch((error) => { throw new Error(`${error.message} ${said.join(" | ")}`); });
  const { movieFile } = (await ask("Radarr", "/api/v3/movie")).find((one) => one.hasFile);
  assert.equal(powershell(`(Get-Item -LiteralPath '${movieFile.path}').LinkType`), "HardLink", powershell(`icacls '${folder}' /t`));
  await app.goTo("/library.html");
  await until("the movie in the Library", () => app.inPage('document.querySelector("#covers").innerHTML.includes("Night of the Living Dead")'));
  await app.picture("empty-5-ready");
  return `${added} > ${said.join(" | ")} > in the Library`;
});
await step("and Windows says that it's ready to watch, one time", async () => {
  await until("the message", () => messages("Ready to watch").length, 130);
  await wait(70_000); // the next time it looks
  const all = messages("Ready to watch");
  assert.deepEqual(all, ["Ready to watch / Night of the Living Dead"]);
  return all.join(", ");
});
await step("the next day Radarr has stopped, and so has Jellyfin. A press starts Radarr, and says what to do about Jellyfin", async () => {
  run("net stop Radarr", os.tmpdir());
  run("taskkill /F /IM jellyfin.exe", os.tmpdir()); // Windows starts this one with the PC, and never in between
  app = await openApp({ file: program, door: 9444 }); // a program that our app started can hold on to the first door for tools
  await app.goTo("/fresh.html");
  await app.sees("You have all five already");
  await pressAgain("Finish setup");
  const [first, ...others] = (await lines()).filter((one) => /: problem/.test(one));
  assert.match(first, /^Set up Jellyfin: problem\. It isn't running\. Open it, or restart the PC it's on\./);
  assert.deepEqual(others, [], diary()); // its links wait for it, and that's no problem of their own
  return first;
});
await step("Jellyfin has only just started again. One more press, and nothing is there twice", async () => {
  run("net start JellyfinServer", os.tmpdir());
  await pressAgain("Try again"); // its door is still shut now, so our button has to wait for it
  assert.equal(await title(), allDone, [...(await lines()), diary()].join("\n"));
  const counts = await Promise.all(["Radarr", "Sonarr"].map(async (name) => (await ask(name, "/api/v3/downloadclient")).length));
  assert.deepEqual(counts, [1, 1], "a second downloader");
});

await step("the button opens Proton VPN, and until you sign in, no VPN is on the list", async () => {
  assert.deepEqual(await post("/api/proton"), {});
  await until("Proton VPN", async () => isRunning("protonvpn.client.exe"), 90);
  await until("its window", async () => /proton/i.test(windows()), 60);
  wholeScreen("empty-9-proton");
  const { cards } = await app.inPage('fetch("/api/vpn").then((reply) => reply.json())');
  assert.deepEqual(cards, []);
  // We read its port and its kill switch from its own files. So are they still where we think, and called that? Only names here.
  const files = powershell('$home2 = "$env:LocalAppData\\Proton\\Proton VPN"; (Get-ChildItem $home2 -Recurse -File -ErrorAction SilentlyContinue | Where-Object FullName -match "Logs|Storage" | ForEach-Object { $_.FullName.Substring($home2.Length + 1) }) -join ", "');
  assert.match(files, /Logs\\client-logs\.txt/, files);
  const keys = powershell('$file = "$env:LocalAppData\\Proton\\Proton VPN\\Storage\\GlobalSettings.json"; if (Test-Path $file) { ((Get-Content -Raw $file | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $_.Name }) -join ", " }');
  const line = powershell('(Get-Content "$env:LocalAppData\\Proton\\Proton VPN\\Logs\\client-logs.txt" -TotalCount 40 | Select-String "^\\S+Z \\| \\w+ +\\| [\\w.]+" | Select-Object -First 1).Matches.Value');
  return `${windows()} | ${files} | ${keys} | ${line}`;
});

async function pressAgain(button) {
  await app.click(button);
  await until("the form", () => app.inPage('!document.querySelector("#fresh").hidden'), 60); // it asks Windows a few things first
  await app.inPage(`(() => {
    const form = document.querySelector("#fresh");
    form.name.value = ${JSON.stringify(username)};
    form.password.value = ${JSON.stringify(password)};
    form.querySelector("[type=checkbox][required]").checked = true;
    form.querySelector("button").click();
  })()`);
  await until("the start", async () => !/^Finish setup$|again$/.test(await title()), 60);
  await until("the end", isOver, 300);
}

finish();
