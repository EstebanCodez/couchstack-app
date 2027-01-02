// Light or dark? Every page runs this before it draws anything. Otherwise you'd see a flash of the wrong one.
const root = document.documentElement;

// Your choice goes in a cookie. The installed app has another door number each time it starts, and a cookie doesn't mind.
function use(theme) {
  root.dataset.theme = theme;
  document.cookie = `theme=${theme}; Max-Age=31536000; Path=/; SameSite=Strict`; // a year, and it starts again on every page
  document.querySelector('[name="theme-color"]')?.setAttribute("content", theme === "light" ? "#f3f6f7" : "#070a0c"); // the bar at the top of a phone
}
const saved = () => (document.cookie.split("; ").includes("theme=light") ? "light" : "dark");
use(saved());

// Did you turn the T. rex off, under About? Then the page knows it before it draws, and keeps no room for him.
const rexNow = () => (document.cookie.split("; ").includes("rex=off") ? "off" : "on");
root.dataset.rex = rexNow();
if (rexNow() === "off") document.cookie = "rex=off; Max-Age=31536000; Path=/; SameSite=Strict"; // this year starts again too

// On a phone the menu only has the pages you want on the couch. This way the others don't flash by.
root.toggleAttribute("data-phone", !["localhost", "127.0.0.1"].includes(location.hostname));

// The button isn't on the page yet when this file starts.
document.addEventListener("DOMContentLoaded", () => {
  const button = document.querySelector("#theme");
  const other = () => (root.dataset.theme === "light" ? "dark" : "light");
  const label = () => (button.title = button.ariaLabel = other() === "light" ? "Light mode" : "Dark mode"); // what a click gets you
  label();
  button.addEventListener("click", () => {
    use(other());
    label();
  });
  addEventListener("pageshow", () => { // you went back? Then the browser shows the old page again, with its old colors
    use(saved());
    label();
    if (rexNow() !== root.dataset.rex) location.reload(); // that one takes a new page
  });
});
