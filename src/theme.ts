// The theme: System (the default: follows the computer's light or dark
// setting, live), Light or Dark. The choice is stored in localStorage and
// applied before first paint by the inline script in app/layout.tsx, which
// reads the same key and works out "system" the same way.

export type Theme = "dark" | "light";
export type ThemePref = "system" | Theme;

const KEY = "mcs.theme";
const META: Record<Theme, string> = { dark: "#1b1a18", light: "#f6f5f3" };
const LIGHT_QUERY = "(prefers-color-scheme: light)";

const systemTheme = (): Theme => (window.matchMedia(LIGHT_QUERY).matches ? "light" : "dark");

/** What the person chose: a theme, or "system" (also when nothing is stored). */
export function getThemePref(): ThemePref {
  try {
    const t = localStorage.getItem(KEY);
    return t === "light" || t === "dark" ? t : "system";
  } catch {
    return "system";
  }
}

/** The theme on screen now. */
export function getTheme(): Theme {
  return document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
}

function apply(theme: Theme): void {
  document.documentElement.setAttribute("data-theme", theme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", META[theme]);
}

export function setThemePref(pref: ThemePref): void {
  try {
    localStorage.setItem(KEY, pref);
  } catch {
    // Private mode or storage full: the theme still applies for this visit.
  }
  apply(pref === "system" ? systemTheme() : pref);
}

/** Light ↔ dark, as an explicit choice (the shortcut and the command palette). */
export function toggleTheme(): Theme {
  const next: Theme = getTheme() === "dark" ? "light" : "dark";
  setThemePref(next);
  return next;
}

// While on System, follow the computer as it changes (e.g. dark at sunset).
if (typeof window !== "undefined" && window.matchMedia) {
  window.matchMedia(LIGHT_QUERY).addEventListener("change", () => {
    if (getThemePref() === "system") apply(systemTheme());
  });
}
