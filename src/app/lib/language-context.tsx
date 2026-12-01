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
import {
  DEFAULT_LANGUAGE,
  isLanguage,
  translations,
  type Language,
  type TranslationKey,
} from "@/app/lib/i18n/translations";

type LanguageContextValue = {
  language: Language;
  /** True once the client has read the stored preference. */
  ready: boolean;
  setLanguage: (language: Language) => void;
  toggleLanguage: () => void;
  /** Translate a key into the active language. */
  t: (key: TranslationKey) => string;
};

const STORAGE_KEY = "attendance-language";

const LanguageContext = createContext<LanguageContextValue | undefined>(undefined);

function applyLanguage(language: Language) {
  // Keep <html lang> in sync so the CSS `[lang="km"]` font rules and screen
  // readers pick up the correct language.
  document.documentElement.setAttribute("lang", language);
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(DEFAULT_LANGUAGE);
  const [ready, setReady] = useState(false);

  // Sync the initial language from storage (defaults to English).
  useEffect(() => {
    let initial: Language = DEFAULT_LANGUAGE;
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (isLanguage(stored)) {
        initial = stored;
      }
    } catch {
      // Ignore storage access errors (e.g. private mode).
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLanguageState(initial);
    applyLanguage(initial);
    setReady(true);
  }, []);

  // Apply the language to the DOM and persist it whenever the language state changes.
  // Keeping this in an effect guarantees the side effects run after commit, never
  // during render, and keeps state updaters pure.
  useEffect(() => {
    applyLanguage(language);
    try {
      window.localStorage.setItem(STORAGE_KEY, language);
    } catch {
      // Ignore storage write errors.
    }
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    setLanguageState(next);
  }, []);

  const toggleLanguage = useCallback(() => {
    setLanguageState((current) => (current === "en" ? "km" : "en"));
  }, []);

  const t = useCallback(
    (key: TranslationKey) => translations[language][key] ?? translations[DEFAULT_LANGUAGE][key],
    [language]
  );

  const value = useMemo<LanguageContextValue>(
    () => ({ language, ready, setLanguage, toggleLanguage, t }),
    [language, ready, setLanguage, toggleLanguage, t]
  );

  return (
    <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>
  );
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) {
    throw new Error("useLanguage must be used within a LanguageProvider");
  }
  return context;
}