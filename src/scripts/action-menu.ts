/** Small <details> menus: close on outside click, Escape, or after choosing an item. */
const menus = () => document.querySelectorAll<HTMLDetailsElement>("details.action-menu[open]");

document.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  for (const menu of menus()) {
    const inside = target ? menu.contains(target) : false;
    const chosen = inside && target?.closest(".action-menu-panel a, .action-menu-panel button");
    if (!inside || chosen) menu.open = false;
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  for (const menu of menus()) {
    menu.open = false;
    menu.querySelector("summary")?.focus();
  }
});

// Opening one menu closes the others.
document.addEventListener("toggle", (event) => {
  const opened = event.target;
  if (!(opened instanceof HTMLDetailsElement) || !opened.open || !opened.classList.contains("action-menu")) return;
  for (const menu of menus()) if (menu !== opened) menu.open = false;
}, true);
