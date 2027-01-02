// Decides who may talk to the middleman. Gives back a reason to refuse, or null when all is well.

export function refuse(req, names) {
  // 1. Did they call us by our own name? A website that sneaks in uses its own.
  if (!names.includes(req.headers.host)) return "Unknown address";

  // 2. Did our own page send this, or somebody else's? Your browser says so, and none means that you typed the address yourself.
  // Somebody else's page never gets to see an answer, but it could keep us busy. Our files are for everybody.
  const { origin, host, "sec-fetch-site": from = "none" } = req.headers;
  const stranger = "You came from another page";
  const path = URL.parse(req.url, "http://localhost")?.pathname ?? ""; // the door reads it the same way, and //x/api/status is a question too
  if (path.startsWith("/api/") && !["same-origin", "none"].includes(from)) return stranger;

  // Only looking? Then the rest doesn't matter, because looking never changes anything.
  if (req.method === "GET") return null;

  // An older browser only says where a change comes from. With Tailscale, your own page starts with https.
  if (origin && ![`http://${host}`, `https://${host}`].includes(origin)) return stranger;

  // 3. Is it JSON? A form on somebody else's page can't send that.
  if (req.headers["content-type"] !== "application/json") return "Send it as JSON";

  return null;
}
