(() => {
  const page = document.documentElement;
  const themeButton = document.getElementById("themeToggle");
  const themeKey = "blog-theme";
  const switcher = document.querySelector(".map-switcher");
  const summary = switcher.querySelector("summary");

  function applyTheme(theme) {
    page.dataset.theme = theme;
    const label = theme === "dark" ? "切换浅色模式" : "切换深色模式";
    themeButton.setAttribute("aria-label", label);
    themeButton.title = label;
  }

  function restoreTheme() {
    try {
      const saved = localStorage.getItem(themeKey);
      if (saved === "dark" || saved === "light") applyTheme(saved);
    } catch (_) {}
  }

  restoreTheme();
  themeButton.addEventListener("click", () => {
    const theme = page.dataset.theme === "dark" ? "light" : "dark";
    applyTheme(theme);
    try { localStorage.setItem(themeKey, theme); } catch (_) {}
  });

  document.addEventListener("click", event => {
    if (switcher.open && !switcher.contains(event.target)) switcher.open = false;
  });
  switcher.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !switcher.open) return;
    switcher.open = false;
    summary.focus();
  });
  window.addEventListener("pageshow", () => {
    switcher.open = false;
    restoreTheme();
  });
})();
