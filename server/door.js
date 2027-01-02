// A door into the middleman. It checks who's knocking, hands out files and passes questions on.
// Your page has one, and phones have one of their own.
import { readFile } from "node:fs/promises";
import http from "node:http";
import { ourFault, Problem } from "./apps.js";

const publicFolder = new URL("../public/", import.meta.url);
const labels = {
  html: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  woff2: "font/woff2",
  txt: "text/plain; charset=utf-8",
  webmanifest: "application/manifest+json",
};

// Tells the browser what this page may load: our own files, and three kinds of pictures. Radarr has its posters from
// themoviedb, Sonarr from thetvdb, and data: is a picture that comes as text, like the QR code.
// The last part keeps our page out of other people's pages.
const posters = "https://image.tmdb.org https://artworks.thetvdb.com";
const rules = {
  "Content-Security-Policy": `default-src 'self'; img-src 'self' data: ${posters}; frame-ancestors 'none'`,
  "Referrer-Policy": "same-origin", // those two don't get to hear where your app lives
  "X-Content-Type-Options": "nosniff", // the label below is right, so don't guess
};

// files: the only ones anybody can get.
// home: which of them you get when you don't ask for one.
// jobs: the only questions anybody can ask, and who answers each one.
// first: the first time, some pages have to wait. See first.js. Phones don't have that.
// refuse: looks at who's asking. Gives a reason to say no, or null.
export function makeDoor({ files, home, jobs, first, refuse }) {
  return http.createServer(async (req, res) => {
    try {
      const address = URL.parse(req.url, "http://localhost"); // null when it isn't one
      if (!address) throw new Problem("That's not an address.", 400);
      const { pathname, searchParams } = address;
      const why = refuse(req, pathname);
      if (why) throw new Problem(why, 403);

      const file = pathname === "/" ? home() : pathname.slice(1);
      if (req.method === "GET" && files.includes(file)) return await sendFile(res, first?.pick(file) ?? file, first?.dress);

      const job = jobs[`${req.method} ${pathname}`];
      if (!job) throw new Problem("There's nothing here.", 404);
      const body = req.method === "POST" ? await readJson(req) : null;
      const answer = await job({ req, res, params: searchParams, body });
      sendJson(res, 200, answer ?? {});
    } catch (error) {
      if (error instanceof Problem) return sendJson(res, error.number, { error: error.message });
      if (error === req.errored) return; // they hung up halfway, so nobody's there to answer
      console.error(error); // a mistake in our own code, so say where it is
      sendJson(res, 500, { error: ourFault });
    }
  });
}

// Nobody needs to send more than a few lines. Without a limit, somebody on your Wi-Fi could fill up your memory.
async function readJson(req) {
  let text = "";
  for await (const piece of req.setEncoding("utf8")) {
    text += piece;
    if (text.length > 10_000) throw new Problem("That's too much.", 413);
  }
  try {
    return JSON.parse(text) ?? {};
  } catch {
    throw new Problem("That's not JSON.", 400);
  }
}

function sendJson(res, number, data) {
  res.writeHead(number, { ...rules, "Content-Type": "application/json" });
  res.end(JSON.stringify(data));
}

async function sendFile(res, name, dress = (page) => page) {
  const contents = await readFile(new URL(name, publicFolder));
  const kind = name.split(".").at(-1);
  const label = labels[kind];
  res.writeHead(200, { ...rules, "Content-Type": label });
  res.end(kind === "html" ? dress(contents) : contents);
}
