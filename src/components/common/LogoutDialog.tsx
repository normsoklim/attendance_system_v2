"use client";

import { useEffect, useRef } from "react";
import { LogOut } from "lucide-react";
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

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, signingOut, onCancel]);

  if (!open) return null;

  return (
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
    </div>
  );
}
