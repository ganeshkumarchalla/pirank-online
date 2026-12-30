(function () {
  try {
    var t = localStorage.getItem("pyrank_theme");
    if (t === "dark" || (!t && window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches)) {
      document.documentElement.setAttribute("data-theme", "dark");
      document.documentElement.style.colorScheme = "dark";
    } else {
      document.documentElement.setAttribute("data-theme", "light");
      document.documentElement.style.colorScheme = "light";
    }
    localStorage.removeItem("py_token");
    localStorage.removeItem("pyrank_boot_v1");
  } catch (_) {}
})();
