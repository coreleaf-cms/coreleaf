// The admin's theme before the first paint (the redesign's R-1, ADR 0019): the
// choice kept in localStorage, "light" or "dark", is set on <html> as
// data-theme; without one, the tokens follow the system's. A classic script at
// the top of <head>, so it blocks the first paint; a file of its own, since the
// admin's policy refuses inline scripts. The key is THEME_KEY of src/theme.ts.
try {
  const theme = localStorage.getItem("cms-admin-theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
} catch {
  // Storage is off: the system's theme.
}
