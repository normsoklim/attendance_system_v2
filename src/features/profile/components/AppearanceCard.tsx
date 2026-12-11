"use client";

import { Check, Moon, Sun } from "lucide-react";
import type { CSSProperties } from "react";
import { useLanguage } from "@/app/lib/language-context";
import { ACCENT_OPTIONS, BACKGROUND_OPTIONS, useTheme } from "@/app/lib/theme-context";

/**
 * Appearance picker shown on the profile screen.
 * Lets the user choose the accent (layout) color, the page background tint,
 * and a light / dark mode — more than just light & dark.
 */
export default function AppearanceCard() {
  const { t } = useLanguage();
  const { theme, accent, customAccent, background, customBackground, backgroundOpacity, setTheme, setAccent, setCustomAccent, setBackground, setCustomBackground, setBackgroundOpacity } =
    useTheme();
  const effectiveOpacity = backgroundOpacity ?? 6;

  return (
    <div className="card appearance-card">
      <div>
        <h2 className="section-title">{t("appearance.title")}</h2>
        <p className="appearance-hint">{t("appearance.subtitle")}</p>
      </div>

      <div className="appearance-section">
        <p className="appearance-label">{t("appearance.colorLabel")}</p>
        <div className="appearance-swatches" role="radiogroup" aria-label={t("appearance.colorLabel")}>
          {ACCENT_OPTIONS.map((option) => {
            const isActive = !customAccent && accent === option.value;
            return (
              <button
                key={option.value}
                type="button"
                className={`appearance-swatch${isActive ? " is-active" : ""}`}
                style={{ "--swatch": option.swatch } as CSSProperties}
                role="radio"
                aria-checked={isActive}
                aria-label={t(option.labelKey)}
                title={t(option.labelKey)}
                onClick={() => {
                  setCustomAccent(null);
                  setAccent(option.value);
                }}
              >
                {isActive && (
                  <span className="appearance-swatch-check">
                    <Check size={18} strokeWidth={3} />
                  </span>
                )}
              </button>
            );
          })}

          {/* Custom color picker */}
          <label
            className={`appearance-swatch appearance-swatch--custom${customAccent ? " is-active" : ""}`}
            style={{ "--swatch": customAccent ?? "#7c8a94" } as CSSProperties}
            title={t("appearance.customColor")}
          >
            <input
              type="color"
              className="appearance-color-input"
              value={customAccent ?? "#7c8a94"}
              aria-label={t("appearance.customColor")}
              onChange={(event) => setCustomAccent(event.target.value)}
            />
            {customAccent ? (
              <span className="appearance-swatch-check">
                <Check size={18} strokeWidth={3} />
              </span>
            ) : (
              <span className="appearance-swatch-custom-icon" aria-hidden="true">
                +
              </span>
            )}
          </label>
        </div>
        {customAccent && (
          <p className="appearance-custom-value">
            {t("appearance.customColor")}: <strong>{customAccent.toUpperCase()}</strong>
          </p>
        )}
      </div>

      <div className="appearance-section">
        <p className="appearance-label">{t("appearance.backgroundLabel")}</p>
        <div className="appearance-swatches" role="radiogroup" aria-label={t("appearance.backgroundLabel")}>
          {BACKGROUND_OPTIONS.map((option) => {
            const isActive = !customBackground && background === option.value;
            return (
              <button
                key={option.value}
                type="button"
                className={`appearance-swatch appearance-swatch--bg${option.value === "rumduol" ? " appearance-swatch--rumduol" : ""}${option.value === "shield" ? " appearance-swatch--shield" : ""}${isActive ? " is-active" : ""}`}
                style={{ "--swatch": option.swatch } as CSSProperties}
                role="radio"
                aria-checked={isActive}
                aria-label={t(option.labelKey)}
                title={t(option.labelKey)}
                onClick={() => {
                  setCustomBackground(null);
                  setBackground(option.value);
                }}
              >
                {isActive && (
                  <span className="appearance-swatch-check appearance-swatch-check--dark">
                    <Check size={18} strokeWidth={3} />
                  </span>
                )}
              </button>
            );
          })}

          {/* Custom background color picker */}
          <label
            className={`appearance-swatch appearance-swatch--custom${customBackground ? " is-active" : ""}`}
            style={{ "--swatch": customBackground ?? "#7c8a94" } as CSSProperties}
            title={t("appearance.customBackground")}
          >
            <input
              type="color"
              className="appearance-color-input"
              value={customBackground ?? "#7c8a94"}
              aria-label={t("appearance.customBackground")}
              onChange={(event) => setCustomBackground(event.target.value)}
            />
            {customBackground ? (
              <span className="appearance-swatch-check appearance-swatch-check--dark">
                <Check size={18} strokeWidth={3} />
              </span>
            ) : (
              <span className="appearance-swatch-custom-icon" aria-hidden="true">
                +
              </span>
            )}
          </label>
        </div>
        {customBackground && (
          <p className="appearance-custom-value">
            {t("appearance.customBackground")}: <strong>{customBackground.toUpperCase()}</strong>
          </p>
        )}
        {(background === "rumduol" || background === "shield") && !customBackground && (
          <div className="appearance-opacity">
            <div className="appearance-opacity-head">
              <label htmlFor="appearance-bg-opacity">{t("appearance.backgroundOpacity")}</label>
              <strong>{effectiveOpacity}%</strong>
            </div>
            <input
              id="appearance-bg-opacity"
              type="range"
              min={0}
              max={100}
              step={1}
              value={effectiveOpacity}
              aria-label={t("appearance.backgroundOpacity")}
              onChange={(event) => setBackgroundOpacity(Number(event.target.value))}
            />
            <p className="appearance-hint">{t("appearance.backgroundOpacityHint")}</p>
          </div>
        )}
      </div>

      <div className="appearance-section">
        <p className="appearance-label">{t("appearance.modeLabel")}</p>
        <div className="appearance-seg" role="radiogroup" aria-label={t("appearance.modeLabel")}>
          <button
            type="button"
            className={theme === "light" ? "active" : ""}
            role="radio"
            aria-checked={theme === "light"}
            onClick={() => setTheme("light")}
          >
            <Sun size={16} /> {t("appearance.light")}
          </button>
          <button
            type="button"
            className={theme === "dark" ? "active" : ""}
            role="radio"
            aria-checked={theme === "dark"}
            onClick={() => setTheme("dark")}
          >
            <Moon size={16} /> {t("appearance.dark")}
          </button>
        </div>
      </div>
    </div>
  );
}