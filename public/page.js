// Starts everything on the page. Each part has its own file.
import "./search.js";
import "./asked.js";
import "./newer.js";
import { onPhone } from "./ask.js";

// The other pages are only for your PC.
document.querySelector("nav").hidden = onPhone;

// A phone's keyboard covers half of what you found. Its Search key puts it away.
document.querySelector("#box").addEventListener("keydown", (event) => {
  if (onPhone && event.key === "Enter") event.target.blur();
});
