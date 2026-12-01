"use client";

import { Languages } from "lucide-react";
import { useLanguage } from "@/app/lib/language-context";

/**
 * Full-width toggle row for use inside the sidebar (matches the nav item style).
 */
export function LanguageToggle() {
  const { language, toggleLanguage, t } = useLanguage();
  const nextLabel = language === "en" ? t("language.khmer") : t("language.english");

  return (
    <button
      type="button"
      className="theme-toggle"
      onClick={toggleLanguage}
      aria-label={t("language.switchTo")}
      title={t("language.switchTo")}
    >
      <span className="theme-toggle-icon">
        <Languages size={17} />
      </span>
      <span className="theme-toggle-label">{nextLabel}</span>
    </button>
  );
}

/**
 * Compact icon-only toggle button for the topbar.
 */
export function LanguageToggleButton() {
  const { language, toggleLanguage, t } = useLanguage();
  const targetLabel = language === "en" ? t("language.khmer") : t("language.english");

  return (
    <button
      type="button"
      className="theme-toggle-button language-toggle-button"
      onClick={toggleLanguage}
      aria-label={`${t("language.switchTo")}: ${targetLabel}`}
      title={`${t("language.switchTo")}: ${targetLabel}`}
    >
      <Languages size={18} />
    </button>
  );
}