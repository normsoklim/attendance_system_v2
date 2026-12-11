"use client";

import { useTheme } from "@/app/lib/theme-context";

/**
 * Rumduol page background (see public/rumduol-background.html).
 * Fixed decorative layer behind the app content: slowly drifting tiled
 * rumduol line-art, a soft centre fade, and falling petals.
 * Rendered only while the "rumduol" background preset is active and no
 * custom background colour overrides it. Styles live in globals.css
 * under `.rumduol-bg` (light = black on white, dark = inverted).
 */
export default function RumduolBackground() {
  const { background, customBackground } = useTheme();

  if (background !== "rumduol" || customBackground) {
    return null;
  }

  return (
    <div className="rumduol-bg" aria-hidden="true">
      <div className="rumduol-pattern" />
      <div className="rumduol-fade" />
      <div className="rumduol-petals">
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>
    </div>
  );
}
