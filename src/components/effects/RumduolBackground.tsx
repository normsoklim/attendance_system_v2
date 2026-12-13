"use client";

import { useTheme } from "@/app/lib/theme-context";

/**
 * Rumduol page background (see public/rumduol-background.html).
 * Fixed decorative layer behind the app content: slowly drifting tiled
 * rumduol line-art, a soft centre fade, and falling petals.
 * Rendered only while the "rumduol" background preset is active and no
 * custom background colour overrides it. Styles live in
 * rumduol-background.css under `.rumduol-bg` (light = black on white,
 * dark = inverted).
 *
 * Motion is split across nested elements so each layer runs ONE simple,
 * eased animation on the compositor (transform/opacity only, no repaint):
 *   .rumduol-pattern        → endless diagonal drift (linear, seamless)
 *   .rumduol-pattern-inner  → gentle "breathing" float (ease-in-out)
 *   .rumduol-petal          → sways left/right (ease-in-out, alternate)
 *   .rumduol-petal i        → falls straight down (linear, fades in/out)
 *   .rumduol-petal b        → the petal shape, tumbling gently
 * Mixing independent eased motions gives organic, silky movement with
 * no piecewise "kinks" or direction snaps.
 */
export default function RumduolBackground() {
  const { background, customBackground } = useTheme();

  if (background !== "rumduol" || customBackground) {
    return null;
  }

  return (
    <div className="rumduol-bg" aria-hidden="true">
      <div className="rumduol-pattern">
        <div className="rumduol-pattern-inner" />
      </div>
      <div className="rumduol-fade" />
      <div className="rumduol-petals">
        <span className="rumduol-petal">
          <i>
            <b />
          </i>
        </span>
        <span className="rumduol-petal">
          <i>
            <b />
          </i>
        </span>
        <span className="rumduol-petal">
          <i>
            <b />
          </i>
        </span>
        <span className="rumduol-petal">
          <i>
            <b />
          </i>
        </span>
        <span className="rumduol-petal">
          <i>
            <b />
          </i>
        </span>
        <span className="rumduol-petal">
          <i>
            <b />
          </i>
        </span>
        <span className="rumduol-petal">
          <i>
            <b />
          </i>
        </span>
      </div>
    </div>
  );
}
