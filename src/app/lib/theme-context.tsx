"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { ReactNode } from "react";
import type { TranslationKey } from "@/app/lib/i18n/translations";

export type Theme = "light" | "dark";

/** Accent (layout) color options the user can pick from. */
export type Accent = "green" | "blue" | "purple" | "rose" | "orange" | "teal";

/** Page background tint options the user can pick from. */
export type Background = "mint" | "slate" | "sand" | "lavender" | "rose" | "rumduol" | "shield";

export type AccentOption = {
  value: Accent;
  /** Swatch color shown in the picker (mid-tone that reads on both themes). */
  swatch: string;
  /** i18n key for the human readable label. */
  labelKey: TranslationKey;
};

export type BackgroundOption = {
  value: Background;
  /** Swatch color shown in the picker (mid-tone that reads on both themes). */
  swatch: string;
  labelKey: TranslationKey;
};

/** Ordered list of accent choices rendered in the appearance picker. */
export const ACCENT_OPTIONS: AccentOption[] = [
  { value: "green", swatch: "#0a8a5a", labelKey: "appearance.accent.green" },
  { value: "blue", swatch: "#2563eb", labelKey: "appearance.accent.blue" },
  { value: "purple", swatch: "#7c3aed", labelKey: "appearance.accent.purple" },
  { value: "rose", swatch: "#e11d48", labelKey: "appearance.accent.rose" },
  { value: "orange", swatch: "#ea580c", labelKey: "appearance.accent.orange" },
  { value: "teal", swatch: "#0d9488", labelKey: "appearance.accent.teal" },
];

/** Ordered list of background choices rendered in the appearance picker. */
export const BACKGROUND_OPTIONS: BackgroundOption[] = [
  { value: "mint", swatch: "#eef2f0", labelKey: "appearance.background.mint" },
  { value: "slate", swatch: "#e7ecf3", labelKey: "appearance.background.slate" },
  { value: "sand", swatch: "#f3ede3", labelKey: "appearance.background.sand" },
  { value: "lavender", swatch: "#efeaf7", labelKey: "appearance.background.lavender" },
  { value: "rose", swatch: "#f7eaf0", labelKey: "appearance.background.rose" },
  { value: "rumduol", swatch: "#ffffff", labelKey: "appearance.background.rumduol" },
  { value: "shield", swatch: "#e8f5e9", labelKey: "appearance.background.shield" },
];

const ACCENT_VALUES = ACCENT_OPTIONS.map((option) => option.value);
const BACKGROUND_VALUES = BACKGROUND_OPTIONS.map((option) => option.value);

function isAccent(value: string | null): value is Accent {
  return value !== null && ACCENT_VALUES.includes(value as Accent);
}

function isBackground(value: string | null): value is Background {
  return value !== null && BACKGROUND_VALUES.includes(value as Background);
}

type ThemeContextValue = {
  theme: Theme;
  accent: Accent;
  /** Custom accent hex color (e.g. "#ff8800") that overrides the preset accent when set. */
  customAccent: string | null;
  background: Background;
  /** Custom background hex color that overrides the preset background when set. */
  customBackground: string | null;
  /** User-chosen pattern opacity (0–100 %) for rumduol/shield backgrounds; null = theme default. */
  backgroundOpacity: number | null;
  /** True once the client has read the stored/system preference. */
  ready: boolean;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
  setAccent: (accent: Accent) => void;
  setCustomAccent: (hex: string | null) => void;
  setBackground: (background: Background) => void;
  setCustomBackground: (hex: string | null) => void;
  setBackgroundOpacity: (value: number | null) => void;
};

const THEME_STORAGE_KEY = "attendance-theme";
const ACCENT_STORAGE_KEY = "attendance-accent";
const CUSTOM_ACCENT_STORAGE_KEY = "attendance-custom-accent";
const BACKGROUND_STORAGE_KEY = "attendance-background";
const CUSTOM_BACKGROUND_STORAGE_KEY = "attendance-custom-background";
const BACKGROUND_OPACITY_STORAGE_KEY = "attendance-background-opacity";
const DEFAULT_ACCENT: Accent = "green";
const DEFAULT_BACKGROUND: Background = "mint";

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function isHexColor(value: string | null): value is string {
  return value !== null && HEX_COLOR_RE.test(value);
}

const ThemeContext = createContext<ThemeContextValue | undefined>(undefined);

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  root.style.colorScheme = theme;
}

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function hexToRgb(hex: string): [number, number, number] {
  const normalized = hex.replace("#", "");
  return [
    parseInt(normalized.slice(0, 2), 16),
    parseInt(normalized.slice(2, 4), 16),
    parseInt(normalized.slice(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (v: number) => clampChannel(v).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/** Mix a hex color toward black (amount < 1) or white (amount > 1). */
function shade(hex: string, factor: number): string {
  const [r, g, b] = hexToRgb(hex);
  if (factor <= 1) {
    return rgbToHex(r * factor, g * factor, b * factor);
  }
  const t = factor - 1;
  return rgbToHex(r + (255 - r) * t, g + (255 - g) * t, b + (255 - b) * t);
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function applyAccent(accent: Accent, customAccent: string | null) {
  const root = document.documentElement;
  // Preset accent is always reflected as an attribute; a custom color, when
  // present, overrides it via inline custom properties (higher priority).
  root.setAttribute("data-accent", accent);
  if (customAccent) {
    root.style.setProperty("--company", customAccent);
    root.style.setProperty("--company-dark", shade(customAccent, 0.82));
    root.style.setProperty("--company-light", shade(customAccent, 1.18));
    root.style.setProperty("--company-glow", rgba(customAccent, 0.15));
    root.style.setProperty("--company-subtle", rgba(customAccent, 0.06));
  } else {
    root.style.removeProperty("--company");
    root.style.removeProperty("--company-dark");
    root.style.removeProperty("--company-light");
    root.style.removeProperty("--company-glow");
    root.style.removeProperty("--company-subtle");
  }
}

function applyBackground(background: Background, customBackground: string | null) {
  // "mint" is the default baked into body, but we set it explicitly for
  // consistency and easy read-back. A custom color, when present, overrides
  // the preset via the --app-bg variable + a flag attribute.
  const root = document.documentElement;
  root.setAttribute("data-background", background);
  if (customBackground) {
    root.style.setProperty("--app-bg", customBackground);
    root.setAttribute("data-custom-background", "true");
  } else {
    root.style.removeProperty("--app-bg");
    root.removeAttribute("data-custom-background");
  }
}

function applyBackgroundOpacity(value: number | null) {
  const root = document.documentElement;
  if (value === null) {
    root.style.removeProperty("--bg-pattern-opacity");
  } else {
    root.style.setProperty("--bg-pattern-opacity", String(value / 100));
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<Theme>("light");
  const [accent, setAccentState] = useState<Accent>(DEFAULT_ACCENT);
  const [customAccent, setCustomAccentState] = useState<string | null>(null);
  const [background, setBackgroundState] = useState<Background>(DEFAULT_BACKGROUND);
  const [customBackground, setCustomBackgroundState] = useState<string | null>(null);
  const [backgroundOpacity, setBackgroundOpacityState] = useState<number | null>(null);
  const [ready, setReady] = useState(false);

  // Sync the initial theme + accent + background from storage or the OS preference.
  useEffect(() => {
    let initialTheme: Theme = "light";
    let initialAccent: Accent = DEFAULT_ACCENT;
    let initialCustomAccent: string | null = null;
    let initialBackground: Background = DEFAULT_BACKGROUND;
    let initialCustomBackground: string | null = null;
    let initialBackgroundOpacity: number | null = null;
    try {
      const storedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (storedTheme === "light" || storedTheme === "dark") {
        initialTheme = storedTheme;
      } else if (window.matchMedia("(prefers-color-scheme: dark)").matches) {
        initialTheme = "dark";
      }
      const storedAccent = window.localStorage.getItem(ACCENT_STORAGE_KEY);
      if (isAccent(storedAccent)) {
        initialAccent = storedAccent;
      }
      const storedCustomAccent = window.localStorage.getItem(CUSTOM_ACCENT_STORAGE_KEY);
      if (isHexColor(storedCustomAccent)) {
        initialCustomAccent = storedCustomAccent;
      }
      const storedBackground = window.localStorage.getItem(BACKGROUND_STORAGE_KEY);
      if (isBackground(storedBackground)) {
        initialBackground = storedBackground;
      }
      const storedCustomBackground = window.localStorage.getItem(CUSTOM_BACKGROUND_STORAGE_KEY);
      if (isHexColor(storedCustomBackground)) {
        initialCustomBackground = storedCustomBackground;
      }
      const storedOpacity = Number(window.localStorage.getItem(BACKGROUND_OPACITY_STORAGE_KEY));
      if (Number.isFinite(storedOpacity) && storedOpacity >= 0 && storedOpacity <= 100 && window.localStorage.getItem(BACKGROUND_OPACITY_STORAGE_KEY) !== null) {
        initialBackgroundOpacity = Math.round(storedOpacity);
      }
    } catch {
      // Ignore storage access errors (e.g. private mode).
    }
    // These synchronous updates mirror what the inline pre-hydration script
    // already applied to <html>, so they do not cause an extra visible render.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setThemeState(initialTheme);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAccentState(initialAccent);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCustomAccentState(initialCustomAccent);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setBackgroundState(initialBackground);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCustomBackgroundState(initialCustomBackground);
    setBackgroundOpacityState(initialBackgroundOpacity);
    applyTheme(initialTheme);
    applyAccent(initialAccent, initialCustomAccent);
    applyBackground(initialBackground, initialCustomBackground);
    applyBackgroundOpacity(initialBackgroundOpacity);
    setReady(true);
  }, []);

  // Follow OS theme changes only when the user has not chosen a theme yet.
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = (event: MediaQueryListEvent) => {
      let hasStored = false;
      try {
        hasStored = Boolean(window.localStorage.getItem(THEME_STORAGE_KEY));
      } catch {
        hasStored = false;
      }
      if (hasStored) return;
      const next: Theme = event.matches ? "dark" : "light";
      setThemeState(next);
      applyTheme(next);
    };
    media.addEventListener("change", handleChange);
    return () => media.removeEventListener("change", handleChange);
  }, []);

  // Apply the theme to the DOM and persist it whenever the theme state changes.
  // Keeping this in an effect (rather than inside event handlers) guarantees the
  // side effects run after commit, never during render, and keeps state updaters pure.
  useEffect(() => {
    applyTheme(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage write errors.
    }
  }, [theme]);

  // Apply + persist the accent color whenever it (or the custom override) changes.
  useEffect(() => {
    applyAccent(accent, customAccent);
    try {
      window.localStorage.setItem(ACCENT_STORAGE_KEY, accent);
      if (customAccent) {
        window.localStorage.setItem(CUSTOM_ACCENT_STORAGE_KEY, customAccent);
      } else {
        window.localStorage.removeItem(CUSTOM_ACCENT_STORAGE_KEY);
      }
    } catch {
      // Ignore storage write errors.
    }
  }, [accent, customAccent]);

  // Apply + persist the background whenever it (or the custom override) changes.
  useEffect(() => {
    applyBackground(background, customBackground);
    try {
      window.localStorage.setItem(BACKGROUND_STORAGE_KEY, background);
      if (customBackground) {
        window.localStorage.setItem(CUSTOM_BACKGROUND_STORAGE_KEY, customBackground);
      } else {
        window.localStorage.removeItem(CUSTOM_BACKGROUND_STORAGE_KEY);
      }
    } catch {
      // Ignore storage write errors.
    }
  }, [background, customBackground]);

  // Apply + persist the user-chosen pattern opacity (rumduol/shield).
  // Guarded by `ready` so the mount run (still null) cannot clear the
  // stored value/variable before the init effect above has loaded it.
  useEffect(() => {
    if (!ready) return;
    applyBackgroundOpacity(backgroundOpacity);
    try {
      if (backgroundOpacity === null) {
        window.localStorage.removeItem(BACKGROUND_OPACITY_STORAGE_KEY);
      } else {
        window.localStorage.setItem(BACKGROUND_OPACITY_STORAGE_KEY, String(backgroundOpacity));
      }
    } catch {
      // Ignore storage write errors.
    }
  }, [backgroundOpacity, ready]);

  const setTheme = useCallback((next: Theme) => {
    setThemeState(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((current) => (current === "dark" ? "light" : "dark"));
  }, []);

  const setAccent = useCallback((next: Accent) => {
    setAccentState(next);
  }, []);

  const setCustomAccent = useCallback((hex: string | null) => {
    setCustomAccentState(hex);
  }, []);

  const setBackground = useCallback((next: Background) => {
    setBackgroundState(next);
  }, []);

  const setCustomBackground = useCallback((hex: string | null) => {
    setCustomBackgroundState(hex);
  }, []);

  const setBackgroundOpacity = useCallback((value: number | null) => {
    setBackgroundOpacityState(value === null ? null : Math.max(0, Math.min(100, Math.round(value))));
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      accent,
      customAccent,
      background,
      customBackground,
      backgroundOpacity,
      ready,
      setTheme,
      toggleTheme,
      setAccent,
      setCustomAccent,
      setBackground,
      setCustomBackground,
      setBackgroundOpacity,
    }),
    [
      theme,
      accent,
      customAccent,
      background,
      customBackground,
      backgroundOpacity,
      ready,
      setTheme,
      toggleTheme,
      setAccent,
      setCustomAccent,
      setBackground,
      setCustomBackground,
      setBackgroundOpacity,
    ]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) {
    throw new Error("useTheme must be used within a ThemeProvider");
  }
  return context;
}