// src/components/face/LivenessChallenge.tsx
// Phase 6 — Active-liveness challenge UI.
//
// Renders below the camera preview. It shows:
//   • a "Start liveness check" button before an attempt begins,
//   • the current challenge + progress bar during an attempt,
//   • a success card once every challenge is complete.
//
// Styled with the shared design-system classes (see globals.css → "Face
// liveness panel") so it blends cleanly into the face-scan dialog instead of
// using ad-hoc utility colours.
//
// This is a client component (event handlers + presentational state only).

"use client";

import type { LivenessChallenge } from "@/types/liveness";
import { CircleCheckBig, ScanFace, Sparkles, X } from "lucide-react";
import { useLanguage } from "@/app/lib/language-context";
import type { TranslationKey } from "@/app/lib/i18n/translations";

type Props = {
  challenges: LivenessChallenge[];
  currentIndex: number;
  passed: boolean;
  onStart: () => void;
  onRetry: () => void;
  /** Optional capture button shown when liveness has passed (attendance flow). */
  onCapture?: () => void;
  /** Closes the face-login flow (shown on the idle/start screen). */
  onClose?: () => void;
};

const CHALLENGE_LABEL_KEYS: Record<LivenessChallenge["type"], TranslationKey> = {
  BLINK: "live.blink",
  TURN_SCREEN_LEFT: "live.turnLeft",
  TURN_SCREEN_RIGHT: "live.turnRight",
  SMILE: "live.smile",
};

export default function LivenessChallenge({
  challenges,
  currentIndex,
  passed,
  onStart,
  onRetry,
  onCapture,
  onClose,
}: Props) {
  const { t } = useLanguage();
  const current = challenges[currentIndex];
  const total = challenges.length;
  const progress = total > 0 ? Math.min(currentIndex / total, 1) : 0;

  if (passed) {
    return (
      <div role="status" className="face-liveness face-liveness--passed">
        <div className="face-liveness-passed-icon">
          <CircleCheckBig size={26} />
        </div>
        <div className="face-liveness-passed-copy">
          <h3 className="face-liveness-passed-title">{t("live.passedTitle")}</h3>
          <p className="face-liveness-passed-text">
            {t("live.passedText")}
          </p>
        </div>
        {onCapture ? (
          <button type="button" onClick={onCapture} className="face-liveness-capture">
            <ScanFace size={18} />
            {t("live.captureFace")}
          </button>
        ) : null}
      </div>
    );
  }

  if (total === 0) {
    return (
      <div className="face-liveness face-liveness--idle">
        <div className="face-liveness-idle-icon">
          <Sparkles size={20} />
        </div>
        <div className="face-liveness-idle-copy">
          <h3 className="face-liveness-idle-title">{t("live.idleTitle")}</h3>
          <p className="face-liveness-idle-text">
            {t("live.idleText")}
          </p>
        </div>
        <button type="button" onClick={onStart} className="face-liveness-start">
          {t("live.start")}
        </button>
        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label={t("live.close")}
            className="face-liveness-close"
          >
            <X size={18} />
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="face-liveness face-liveness--active">
      <div className="face-liveness-head">
        <span className="face-liveness-eyebrow">
          <ScanFace size={14} />
          {t("live.eyebrow")}
        </span>
        <span className="face-liveness-count">
          {t("live.step")} {Math.min(currentIndex + 1, total)} {t("dash.of")} {total}
        </span>
      </div>

      <div className="face-liveness-progress">
        <span style={{ width: `${progress * 100}%` }} />
      </div>

      {current ? (
        <div aria-live="polite" className="face-liveness-challenge">
          <span className="face-liveness-challenge-label">
            {t(CHALLENGE_LABEL_KEYS[current.type])}
          </span>
          <span className="face-liveness-challenge-hint">
            {t("live.hint")}
          </span>
        </div>
      ) : null}

      <button type="button" onClick={onRetry} className="face-liveness-restart">
        {t("live.restart")}
      </button>
    </div>
  );
}
