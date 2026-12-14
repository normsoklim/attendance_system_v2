"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { LogOut, X } from "lucide-react";
import { useLanguage } from "@/app/lib/language-context";

export interface LogoutDialogProps {
  open: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  signingOut?: boolean;
}

export default function LogoutDialog({
  open,
  onConfirm,
  onCancel,
  signingOut = false,
}: LogoutDialogProps) {
  const { t } = useLanguage();
  const confirmRef = useRef<HTMLButtonElement>(null);

  // Close on Escape and move focus to the confirm button when opened.
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !signingOut) {
        onCancel();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    confirmRef.current?.focus();

    // Lock body scroll while the sheet is open (the sidebar drawer already
    // locks it on mobile; this covers the topbar entry point too).
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, signingOut, onCancel]);

  if (!open) return null;

  // Rendered through a portal on <body>: the sidebar drawer is transformed
  // on mobile (translateX), which makes it the containing block for fixed
  // descendants — without the portal the backdrop/sheet were sized to the
  // 320px drawer and clipped off-screen instead of covering the viewport.
  return createPortal(
    <div
      className="logout-dialog-backdrop"
      onClick={signingOut ? undefined : onCancel}
      role="dialog"
      aria-modal="true"
      aria-labelledby="logout-dialog-title"
      aria-describedby="logout-dialog-message"
    >
      <div
        className="logout-dialog"
        onClick={(e) => e.stopPropagation()}
      >
        <span className="logout-dialog-handle" aria-hidden="true" />
        <button
          type="button"
          className="logout-dialog-close"
          onClick={onCancel}
          disabled={signingOut}
          aria-label={t("logout.cancel")}
        >
          <X size={18} />
        </button>
        <div className="logout-dialog-content">
          <div className="logout-dialog-icon">
            <LogOut size={26} />
          </div>
          <h2 id="logout-dialog-title" className="logout-dialog-title">
            {t("logout.signOutTitle")}
          </h2>
          <p id="logout-dialog-message" className="logout-dialog-message">
            {t("logout.signOutMessage")}
          </p>
          <div className="logout-dialog-actions">
            <button
              type="button"
              className="logout-dialog-cancel"
              onClick={onCancel}
              disabled={signingOut}
            >
              {t("logout.cancel")}
            </button>
            <button
              ref={confirmRef}
              type="button"
              className="logout-dialog-confirm"
              onClick={onConfirm}
              disabled={signingOut}
            >
              {signingOut ? (
                <>
                  <span className="logout-dialog-spinner" aria-hidden="true" />
                  {t("logout.signingOut")}
                </>
              ) : (
                t("logout.signOutConfirm")
              )}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
