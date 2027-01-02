// Your settings live outside the project, in a folder of their own. For you that's .couchstack, in your Windows user's folder.
// apps.json says where each app is. The keys are somewhere else, so you can't share them by accident.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { Problem } from "./apps.js";

export const usualFolder = path.join(homedir(), ".couchstack");

// keys knows where the keys are: in secrets.env, or in the safe that desktop/ brings along.
export async function openSettings(folder, keys = keysInFile(folder)) {
  const apps = await readList(folder, "apps.json", []); // nothing there yet? Then this is the first time
  const phones = await readList(folder, "phones.json", { away: "", list: [] }); // the ones you said yes to
  const seeding = await readList(folder, "seeding.json", {}); // see seeding.js
  const updates = await readList(folder, "updates.json", {}); // see update.js
  const first = { ...(await readList(folder, "first.json", {})) }; // see first.js
  const secrets = await keys.read();

  // Remember where an app is, and the key that worked. apps.json only gets the name of the key.
  // First on your drive, and then in here, because what isn't on your drive doesn't count.
  async function save({ type, name, address, key }) {
    const old = apps.find((one) => one.type === type);
    const app = old ? { ...old, address } : { name, type, address, key: `${type.toUpperCase()}_API_KEY` };
    await keys.save({ ...secrets, [app.key]: key }, app.key);
    secrets[app.key] = key;
    await writeWhole(folder, "apps.json", JSON.stringify(old ? apps.map((one) => (one === old ? app : one)) : [...apps, app], null, 2));
    if (old) old.address = address;
    else apps.push(app);
  }

  const saveSeeding = () => writeWhole(folder, "seeding.json", JSON.stringify(seeding, null, 2));
  const saveUpdates = () => writeWhole(folder, "updates.json", JSON.stringify(updates, null, 2));
  const saveFirst = () => writeWhole(folder, "first.json", JSON.stringify(first, null, 2));
  const savePhones = () => writeWhole(folder, "phones.json", JSON.stringify(phones, null, 2));

  return {
    apps,
    getSecret: (name) => secrets[name],
    save: (app) => inTurn(() => save(app)),
    phones,
    savePhones: () => inTurn(savePhones),
    seeding,
    saveSeeding: () => inTurn(saveSeeding),
    updates,
    saveUpdates: () => inTurn(saveUpdates),
    first,
    saveFirst: () => inTurn(saveFirst),
  };
}

// Two saves at the same moment would write over each other. So each one waits for the one before.
let last = Promise.resolve();
const inTurn = (work) => (last = last.catch(() => {}).then(work));

// The keys in secrets.env. When one changes, only its own line changes.
function keysInFile(folder) {
  return {
    read: async () => parseEnv(await readIfThere(folder, "secrets.env")),
    async save(secrets, name) {
      const text = await readIfThere(folder, "secrets.env");
      const lines = text.split(/\r?\n/).filter((line) => !line.startsWith(`${name}=`));
      while (lines.at(-1) === "") lines.pop();
      await writeWhole(folder, "secrets.env", [...lines, `${name}=${secrets[name]}`, ""].join("\n"));
    },
  };
}

// Some Windows programs put an invisible mark at the start of a file, or write two bytes for every letter.
// That second kind always starts with ff fe. TextDecoder knows both, and leaves the mark out.
export async function readText(folder, name) {
  const bytes = await readFile(path.join(folder, name));
  return new TextDecoder(bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : "utf-8").decode(bytes);
}

async function readIfThere(folder, name) {
  try {
    return await readText(folder, name);
  } catch (error) {
    if (error.code === "ENOENT") return ""; // there is no such file
    throw error;
  }
}

// A typo or a broken disk can damage a list. Then put it aside and start with an empty one, or the app never opens again.
async function readList(folder, name, empty) {
  const text = await readIfThere(folder, name);
  if (!text) return empty;
  try {
    return JSON.parse(text);
  } catch (error) {
    console.error(`${name} is damaged, so Couchstack starts without it. The old one is now called ${name}.broken.`, error.message);
    await rename(path.join(folder, name), path.join(folder, `${name}.broken`));
    return empty;
  }
}

// Write a new file next to the old one, then swap them. If the power goes out halfway, the old one is still whole.
// flush waits until the new one is really on the disk, because Windows likes to do that later.
export async function writeWhole(folder, name, contents) {
  const file = path.join(folder, name);
  try {
    await mkdir(folder, { recursive: true });
    await writeFile(`${file}.new`, contents, { flush: true });
    await swap(`${file}.new`, file);
  } catch (error) {
    if (error.code !== "ENOSPC") throw error; // that's Node's name for a full drive
    throw new Problem("Couldn't save this, because your Windows drive is full. In Windows, open Settings > System > Storage and click Temporary files. Make sure Downloads is unchecked, or you lose the files in it. Uncheck Recycle Bin too if you still want something from it. Click Remove files, then try again.");
  }
}

// Is a virus scanner or a backup looking at the file right now? Then Windows says no to a swap. So keep trying for two seconds.
async function swap(from, to, tries = 10) {
  try {
    await rename(from, to);
  } catch (error) {
    if (!tries || !["EPERM", "EACCES", "EBUSY"].includes(error.code)) throw error;
    await new Promise((done) => setTimeout(done, 200));
    await swap(from, to, tries - 1);
  }
}
