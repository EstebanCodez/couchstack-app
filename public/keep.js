// A phone loses a page when you close its tab. So this says how to get an icon, until you say you know.
import { ask, onPhone } from "./ask.js";

const tip = document.querySelector("#tip");
const hasIcon = navigator.standalone || matchMedia("(display-mode: standalone)").matches; // you opened it with the icon
const isApple = /iPhone|iPad|Mac/.test(navigator.userAgent); // an iPad says that it's a Mac
const seen = document.cookie.split("; ").includes("keep=no");
const remember = () => (document.cookie = "keep=no; Max-Age=31536000; Path=/; SameSite=Strict");
if (seen) remember(); // Safari forgets it after a week. So every visit starts that week again

tip.querySelector("#how").textContent = isApple
  ? "In Safari, tap Share, then Add to Home Screen. If you don't see Share, tap the Page Menu button first."
  : "In Chrome, tap the three dots, then Install and create shortcut.";

tip.querySelector("button").addEventListener("click", () => {
  remember();
  tip.hidden = true;
  document.querySelector("#box").focus(); // the button is gone, so the keyboard goes on in the search box
});

// An icon only works on a phone that's paired, so wait for that.
if (onPhone && !hasIcon && !seen) ask("/api/pair").then(({ allowed }) => (tip.hidden = !allowed), () => {});
