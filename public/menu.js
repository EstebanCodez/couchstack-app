// The menu on a phone. It only gets the pages you want on the couch. The others are for your PC.
import { onPhone } from "./ask.js";

const couch = ["index.html", "library.html"];
const menu = document.querySelector("nav");

if (onPhone) {
  for (const link of menu.querySelectorAll("a")) link.hidden = !couch.includes(link.getAttribute("href"));
}
menu.hidden = false;
