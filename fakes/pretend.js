// What all five pretend apps have in common: they check the key, then look up the answer in a list.
import http from "node:http";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { text } from "node:stream/consumers";

// key is what you have to send along. Is there more than one way in? Then it's a list.
export function pretend({ port, name, world, key, answers }) {
  const server = http.createServer(async (req, res) => {
    world.questions = (world.questions ?? 0) + 1; // a test can wait until nobody asks anything: see quiet in all.js
    world.busy = (world.busy ?? 0) + 1;
    res.once("close", () => world.busy--);
    const send = (number, data, label = "application/json", more = {}) => {
      res.writeHead(number, { "Content-Type": label, ...more });
      res.end(data);
    };
    const { pathname, searchParams: params } = new URL(req.url, "http://localhost");
    const mood = world.moods[name];
    if (mood === "closed") return req.socket.destroy(); // hang up, like nobody's home
    if (mood === "slow") await fiveSeconds(res);
    if (world.hangs === `${req.method} ${pathname}`) await once(res, "close"); // it never answers this one. The rest works
    if (res.destroyed) return; // whoever asked has given up

    if (mood === "rubbish") return send(200, "<html>oops</html>", "text/html");
    if (mood === "starting") return send(503, "<html>Loading</html>", "text/html"); // like Jellyfin, when your PC has only now started

    // In a test you can let one question go wrong, like "DELETE /api/v3/movie/1".
    const isHiccup = world.hiccup === `${req.method} ${pathname}`; // and this one goes wrong only once
    if (isHiccup) delete world.hiccup;
    if (isHiccup || world.trips === `${req.method} ${pathname}`) return send(500, '{ "message": "Oops" }');
    const answer = answers[`${req.method} ${pathname}`] ?? answers[`${req.method} ${pathname.replace(/\/\d+$/, "/:id")}`];
    if (!answer) return send(404, "");
    const hasKey = mood !== "newkey" && Object.values(req.headers).some((one) => [key].flat().includes(one));
    if (!hasKey && !answer.open?.()) return send(401, "");

    const sent = await text(req);
    const isForm = req.headers["content-type"]?.startsWith("application/x-www-form-urlencoded");
    const body = isForm ? Object.fromEntries(new URLSearchParams(sent)) : sent ? JSON.parse(sent) : null;
    const [number, data, more] = await answer({ params, body, headers: req.headers, id: Number(pathname.split("/").at(-1)) });
    send(number, data === undefined ? "" : JSON.stringify(data), "application/json", more);
  });
  server.listen(port, "127.0.0.1");
  return server;
}

// How long "slow" takes. Shorter when whoever asked hangs up before that.
const fiveSeconds = (res) =>
  new Promise((done) => {
    setTimeout(done, 5000).unref(); // unref means: don't keep the program running only for this
    res.on("close", done);
  });

// For answers you get without a key. Is that only for a while? Then when says if it's still so.
export const open = (answer, when = () => true) => Object.assign((question) => answer(question), { open: when });

// "tmdb:653" finds one, "phantom" finds everything with that word in the title.
export function find(list, term) {
  const number = /^t[mv]db:(\d+)$/.exec(term)?.[1];
  if (number) return list.filter((item) => item.number === Number(number));
  const plain = (text) => text.toLowerCase().replaceAll("&", "and"); // the real ones find both
  return list.filter((item) => plain(item.title).includes(plain(term)));
}

// The real apps give you the address of a picture. These give you the whole picture as text, so it works on a phone too.
export function posters({ poster }) {
  if (!poster) return [];
  const picture = readFileSync(new URL(`posters/${poster}.svg`, import.meta.url), "base64");
  return [{ coverType: "poster", remoteUrl: `data:image/svg+xml;base64,${picture}` }];
}
