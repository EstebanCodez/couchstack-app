// Starts everything on the page. Each part has its own file.
import "./search.js";
import "./asked.js";
import "./menu.js";
import "./newer.js";
import "./keep.js";
import { onPhone } from "./ask.js";

// A phone's keyboard covers half of what you found. Its Search key puts it away.
document.querySelector("#box").addEventListener("keydown", (event) => {
  if (onPhone && event.key === "Enter") event.target.blur();
});
