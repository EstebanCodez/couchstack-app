// What happens when qBittorrent and Jellyfin get a newer version? On a real Windows computer, with an older one of both.
import { existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { double, finish, isRunning, powershell, step, until } from "./on-windows.mjs";

const flags = "--exact --source winget --silent --accept-package-agreements --accept-source-agreements --disable-interactivity";
const ids = { qbittorrent: "qBittorrent.qBittorrent", jellyfin: "Jellyfin.Server" };
const say = (words) => powershell(`${words} 2>&1 | Out-String -Width 200`).replace(/[^\x20-\x7e\r\n]/g, "").split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !/^[-\\|/ ]+$/.test(line)).join(" ~ ");
const qb = "C:\\Program Files\\qBittorrent\\qbittorrent.exe";
const jf = "C:\\Program Files\\Jellyfin\\Server\\jellyfin.exe";
const versionOf = (file) => (existsSync(file) ? powershell(`(Get-Item '${file}').VersionInfo.ProductVersion`) : "not there");
const service = () => powershell("(Get-Service JellyfinServer -ErrorAction SilentlyContinue).Status");
const jellyfinSays = () => fetch("http://127.0.0.1:8096/System/Info/Public", { signal: AbortSignal.timeout(4000) }).then((reply) => reply.json()).then((one) => one.Version, (error) => error.message);
const qbSays = () => fetch("http://127.0.0.1:8080/api/v2/app/version", { signal: AbortSignal.timeout(4000) }).then((reply) => reply.text(), (error) => error.message);
const versions = {};

await step("winget", async () => say("winget --version; winget source update --name winget"));
for (const [type, id] of Object.entries(ids)) {
  await step(`the versions of ${type}`, async () => {
    const start = Date.now();
    const all = say(`winget show --id ${id} --exact --source winget --versions --accept-source-agreements --disable-interactivity`);
    versions[type] = all.split(" ~ ").filter((line) => /^\d+(\.\d+)+$/.test(line));
    return `${Date.now() - start} ms. ${all.slice(0, 400)}`;
  });
  await step(`what winget show says about ${type}`, async () => say(`winget show --id ${id} --exact --source winget --accept-source-agreements --disable-interactivity`).slice(0, 300));
  await step(`an older ${type}`, async () => `${versions[type][1]}: ${say(`winget install ${id} --version ${versions[type][1]} ${flags}`).slice(-300)}`);
}
await step("both are there", async () => `${versionOf(qb)}, ${versionOf(jf)}, service ${service()}, Jellyfin says ${await until("Jellyfin", async () => { const one = await jellyfinSays(); return /^\d/.test(one) && one; }, 90)}`);
await step("what winget thinks of them", async () => say("winget list --source winget --accept-source-agreements --disable-interactivity --id qBittorrent.qBittorrent --exact; winget list --source winget --disable-interactivity --id Jellyfin.Server --exact; winget upgrade --source winget --disable-interactivity").slice(0, 1500));

const ini = path.join(process.env.APPDATA, "qBittorrent", "qBittorrent.ini");
await step("qBittorrent runs, with a web page", async () => {
  mkdirSync(path.dirname(ini), { recursive: true });
  writeFileSync(ini, ["[LegalNotice]", "Accepted=true", "[Preferences]", "WebUI\\Enabled=true", "WebUI\\Address=127.0.0.1", "WebUI\\Port=8080", "WebUI\\LocalHostAuth=false"].join("\r\n"));
  await double(qb);
  return until("its web page", async () => { const one = await qbSays(); return /^v\d/.test(one) && one; }, 60);
});
await step("the newest qBittorrent, while the old one runs", async () => {
  const start = Date.now();
  const words = say(`winget install ${ids.qbittorrent} ${flags}; "exit $LASTEXITCODE"`).slice(-300);
  return `${Math.round((Date.now() - start) / 1000)} s. ${words}. File ${versionOf(qb)}, running ${isRunning("qbittorrent.exe")}, page ${await qbSays()}`;
});
await step("close it, and once more", async () => {
  powershell("Stop-Process -Name qbittorrent -Force -ErrorAction SilentlyContinue");
  await until("it's closed", () => !isRunning("qbittorrent.exe"), 20);
  const start = Date.now();
  const words = say(`winget install ${ids.qbittorrent} ${flags}; "exit $LASTEXITCODE"`).slice(-300);
  return `${Math.round((Date.now() - start) / 1000)} s. ${words}. File ${versionOf(qb)}, settings ${existsSync(ini) && statSync(ini).size}, running ${isRunning("qbittorrent.exe")}`;
});
await step("the newest Jellyfin, while the old one runs", async () => {
  const start = Date.now();
  const seen = [];
  const busy = new Promise((done) => setTimeout(done, 0)).then(() => say(`winget install ${ids.jellyfin} ${flags}; "exit $LASTEXITCODE"`).slice(-300));
  const words = await busy;
  for (let i = 0; i < 20; i++) {
    const now = `${service()} ${await jellyfinSays()}`;
    if (seen.at(-1)?.now !== now) seen.push({ at: Math.round((Date.now() - start) / 1000), now });
    await wait(2000);
  }
  return `${words}. File ${versionOf(jf)}. ${seen.map(({ at, now }) => `${at}s ${now}`).join(" > ")}`;
});
finish();
