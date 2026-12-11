"use client";

import { useTheme } from "@/app/lib/theme-context";

/**
 * Shield Leaf page background (profile → Appearance → Background → Shield Leaf).
 * Fixed decorative layer behind the app content: a soft mesh-gradient
 * base with the shield-leaf logo (public/loading-logo.png) cropped into
 * the bottom-right corner as a muted, edge-faded watermark with halo
 * rings — the centre stays clean. Rendered only while the "shield"
 * background preset is active and no custom background colour overrides
 * it. Styles live in rumduol-background.css under `.shield-bg`.
 */
export default function ShieldBackground() {
  const { background, customBackground } = useTheme();

  if (background !== "shield" || customBackground) {
    return null;
  }

  return (
    <div className="shield-bg" aria-hidden="true">
      <div className="shield-pattern" />
      <div className="shield-fade" />
    </div>
  );
}
