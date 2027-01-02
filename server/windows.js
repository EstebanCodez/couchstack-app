// What we do to Windows itself: get programs, start them, make folders. The tests bring a pretend PC instead.
import { execFile, spawn } from "node:child_process";
import { pbkdf2Sync, randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { Problem } from "./apps.js";
import { readProton } from "./proton.js";

const { ProgramData, ProgramFiles, APPDATA } = process.env;

// id is what winget calls it, and file is where it ends up. winget is a part of Windows that gets programs for you.
// Three of them are a service: Windows starts those itself, now and with your PC. args is only for the two that aren't.
const programs = {
  radarr: { id: "TeamRadarr.Radarr", file: `${ProgramData}\\Radarr\\bin\\Radarr.exe`, service: "Radarr" },
  sonarr: { id: "TeamSonarr.Sonarr", file: `${ProgramData}\\Sonarr\\bin\\Sonarr.exe`, args: ["/nobrowser"] },
  prowlarr: { id: "TeamProwlarr.Prowlarr", file: `${ProgramData}\\Prowlarr\\bin\\Prowlarr.exe`, service: "Prowlarr" },
  qbittorrent: { id: "qBittorrent.qBittorrent", file: `${ProgramFiles}\\qBittorrent\\qbittorrent.exe`, args: [] },
  jellyfin: { id: "Jellyfin.Server", file: `${ProgramFiles}\\Jellyfin\\Server\\jellyfin.exe`, service: "JellyfinServer" },
  proton: { id: "Proton.ProtonVPN", file: `${ProgramFiles}\\Proton\\VPN\\ProtonVPN.Launcher.exe`, args: [] }, // your VPN, if you want this one
};

const run = (program, words) => promisify(execFile)(program, words, { windowsHide: true }); // no black window
const powershell = async (words) => (await run("powershell", ["-NoProfile", "-Command", words])).stdout.trim();

export const windows = {
  has: (type) => existsSync(programs[type].file),
  readProton,

  // The drives that can hold your movies, and how much room they have. NTFS is what lets one movie have two names.
  async drives() {
    if (process.platform !== "win32") return null;
    const found = await powershell(`[IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq "Fixed" -and $_.IsReady -and $_.DriveFormat -eq "NTFS" } | ForEach-Object { "$($_.Name[0]): $($_.AvailableFreeSpace)" }`);
    return found.split(/\r?\n/).filter(Boolean).map((line) => {
      const [name, free] = line.split(" ");
      return { name, free: Number(free) };
    });
  },

  // Is there another VPN on this PC? This reads the names in Settings > Apps. No answer? Then it counts as no.
  async otherVpn() {
    const places = ["HKLM:\\Software", "HKLM:\\Software\\WOW6432Node", "HKCU:\\Software"].map((one) => `${one}\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*`);
    const names = "VPN|WireGuard|Mullvad|Windscribe|Surfshark|TunnelBear|Private Internet Access";
    const found = await powershell(`(Get-ItemProperty ${places.join(", ")} -ErrorAction SilentlyContinue | Where-Object DisplayName -match "${names}" | Select-Object -First 1).DisplayName`).catch(() => "");
    return found || null;
  },

  // Windows only asks you once, because there's one program that needs your Yes: a PowerShell that starts all the others.
  // winget gets one thing at a time. So each app has its own winget: they download together, and wait for each other to
  // install. Proton VPN starts when the five are there, and this doesn't wait for it: its installer can take minutes.
  async install(types) {
    const five = types.filter((type) => type !== "proton");
    const flags = "--exact --source winget --silent --no-upgrade --accept-package-agreements --accept-source-agreements --disable-interactivity";
    const get = (type) => `Start-Process winget 'install ${programs[type].id} ${flags}' -WindowStyle Hidden -PassThru`;
    const words = [
      "if (!(Get-Command winget -ErrorAction SilentlyContinue)) { exit 9 }", // somebody else said Yes, and never signed in here
      "winget source update --name winget", // the first time winget runs, it gets its list. Five at once would get in each other's way
      `$all = @(${five.map(get).join("; ")})`,
      "$all | ForEach-Object { $_.WaitForExit() }",
      ...five.map((type) => `if (!(Test-Path '${programs[type].file}')) { (${get(type)}).WaitForExit() }`), // a download can stop halfway, so once more
      ...(types.includes("proton") ? [get("proton")] : []),
    ].join("; ");
    await powershell(`$null = Get-Command winget -ErrorAction Stop; $it = Start-Process powershell '-NoProfile -Command ${words.replaceAll("'", "''")}' -Verb RunAs -WindowStyle Hidden -PassThru -ErrorAction Stop; $it.WaitForExit(); if ($it.ExitCode -eq 9) { throw 'no winget' }`).catch((error) => {
      console.error(error.message);
      throw new Problem("Nothing was installed. Try again, and click Yes when Windows asks. If it didn't ask anything, get App Installer from the Microsoft Store first. If it asked for somebody else's password, that person has to sign in to this PC once first.");
    });
    // Sonarr starts with the PC for whoever said Yes. Was that somebody else, with their password? Then put it on your own list too.
    const isOnList = existsSync(`${APPDATA}\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Sonarr.lnk`);
    if (types.includes("sonarr") && windows.has("sonarr") && !isOnList) await startWithPC("Sonarr", `"${programs.sonarr.file}" /nobrowser`);
  },

  // Is winget still getting something? This says how many of them are busy.
  isInstalling: async () => (await run("tasklist", ["/fi", "imagename eq winget.exe"]).catch(() => ({ stdout: "" }))).stdout.split("winget.exe").length - 1,

  // Starts it like a double-click does, so it stays open when our own app closes. Did a service stop? Then only Windows can
  // start it again. Is it still busy stopping? Then this waits for that first. Jellyfin's wants admin rights, and we don't have those.
  async open(type) {
    const { file, args, service } = programs[type];
    if (service) {
      const words = `$it = Get-Service ${service}; if ($it.Status -eq "StopPending") { $it.WaitForStatus("Stopped", "00:00:30") }; Start-Service $it.Name`;
      return powershell(words).catch((error) => console.error(error.message));
    }
    const program = spawn(file, args, { detached: true, stdio: "ignore", cwd: path.dirname(file) });
    await once(program, "spawn");
    program.unref();
  },

  // Jellyfin skips a folder that's empty. So the two for movies and shows get a small file.
  async makeFolders({ downloads, movies, tv }) {
    for (const folder of [downloads, movies, tv]) await mkdir(folder, { recursive: true });
    for (const folder of [movies, tv]) await writeFile(path.join(folder, ".ready"), "");
  },

  // Radarr, Sonarr and Prowlarr open their door to your whole network, and without a login they give their key to anybody who asks.
  // They run as soon as Windows has them, and we only get to their login minutes later. So this says "only this PC" before that.
  // Then Windows has nothing to ask about Sonarr's door either. And with LaunchBrowser off, your browser doesn't open its page
  // every time you sign in.
  keepInside: (name, door) =>
    writeFirst(`${ProgramData}\\${name}\\config.xml`, [
      "<Config>", "  <BindAddress>127.0.0.1</BindAddress>", `  <Port>${door}</Port>`, "  <LaunchBrowser>False</LaunchBrowser>", "</Config>",
    ]),

  // qBittorrent shows its web page only when its settings say so, and with these it can't download anything until you pick a VPN.
  // So we write them before it starts for the first time. Did you uninstall it once? Then those from last time get another name.
  async writeFirstSettings({ name, password }, card, folder, wasGone) {
    const file = `${APPDATA}\\qBittorrent\\qBittorrent.ini`;
    if (wasGone) {
      await rename(file, `${file}.${Date.now()}.old`).catch((error) => {
        if (error.code === "ENOENT") return; // there are none, and that's how it usually is
        console.error(error);
        throw new Problem("Old settings of qBittorrent are in the way. Restart your PC, then try again."); // it would start with those
      });
    }
    const isNew = await writeFirst(file, [
      "[LegalNotice]", "Accepted=true", // you checked that on our page
      "[BitTorrent]", `Session\\Interface=${card}`, `Session\\InterfaceName=${card}`,
      `Session\\DefaultSavePath=${folder.replaceAll("\\", "/")}`, // a \ means something else in this file
      "Session\\QueueingSystemEnabled=false", // with it on, three dead downloads hold up all the others
      "[GUI]", "StartUpWindowState=Hidden", // only an icon next to the clock
      "[Preferences]", "WebUI\\Enabled=true", "WebUI\\Address=127.0.0.1", "WebUI\\Port=8080",
      `WebUI\\Username=${name}`, `WebUI\\Password_PBKDF2="@ByteArray(${scramble(password)})"`,
    ]);
    if (!isNew) return;
    // And from now on it starts with your PC. You can switch that off in qBittorrent, under Tools > Options > Behavior.
    await startWithPC("qBittorrent", `"${programs.qbittorrent.file}"`);
  },
};

// Puts a program on your own list of what starts with your PC.
const startWithPC = (name, words) =>
  run("reg", ["add", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run", "/v", name, "/d", words, "/f"]);

// Makes a settings file for a program that never ran here. Is there one already? Then that one stays, and you get false.
async function writeFirst(file, lines) {
  await mkdir(path.dirname(file), { recursive: true });
  try {
    await writeFile(file, lines.join("\r\n"), { flag: "wx" }); // wx: only when it isn't there
    return true;
  } catch (error) {
    if (error.code === "EEXIST") return false;
    throw error;
  }
}

// qBittorrent never keeps your password itself, only something it can compare it with. This makes that, the way it does it.
function scramble(password) {
  const salt = randomBytes(16);
  return [salt, pbkdf2Sync(password, salt, 100_000, 64, "sha512")].map((one) => one.toString("base64")).join(":");
}
