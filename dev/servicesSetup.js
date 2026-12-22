// Before anything reads them: ?theme=light|dark and ?lang=en|zh-CN pick the harness's theme and language.
try {
  var query = new URLSearchParams(location.search);
  var theme = query.get("theme");
  if (theme === "light" || theme === "dark") localStorage.setItem("lattice.theme", theme);
  var lang = query.get("lang");
  if (lang === "en" || lang === "zh-CN") localStorage.setItem("lattice.locale", lang);
} catch (e) {
  /* storage may be unavailable; the app falls back to dark and to the browser's language */
}
