// src/features/attendance/components/early-checkout-modal.tsx
// Early check-out dialog — a custom, modern modal (no SweetAlert).
//
// Lets an employee record an early check-out (before the scheduled end-of-day
// time) by picking a reason from quick-select options and, optionally, adding a
// short note. Picking a preset reason keeps submission to a single tap; "Other"
// reveals a required text field for a custom reason.

"use client";

import { useEffect, useState } from "react";
import { AlertCircle, Check, CheckCircle2, Clock, Loader2, LogOut, X } from "lucide-react";

export type EarlyCheckoutSubmitResult = { ok: boolean; message?: string };

/** Which early check-out this dialog records — affects the copy only. */
export type EarlyCheckoutMode = "end-of-day" | "lunch";

type Props = {
  open: boolean;
  onClose: () => void;
  /** Which boundary the early check-out is before. Defaults to "end-of-day". */
  mode?: EarlyCheckoutMode;
  /** Called with the composed reason. Resolve to { ok } to show success. */
  onSubmit: (reason: string) => Promise<EarlyCheckoutSubmitResult>;
};

const COPY: Record<
  EarlyCheckoutMode,
  {
    title: string;
    subtitle: string;
    successTitle: string;
    successSub: string;
    info: string;
    confirm: string;
    successBody: string;
  }
> = {
  "end-of-day": {
    title: "Check out early",
    subtitle: "Let us know why you are leaving before your scheduled end time.",
    successTitle: "Early check-out recorded",
    successSub: "Your early departure has been saved.",
    info: "You are checking out before your scheduled end time. Please pick the reason that best fits.",
    confirm: "Confirm early check-out",
    successBody:
      "Your reason has been saved with today's attendance. Have a good rest of your day!",
  },
  lunch: {
    title: "Check out for lunch early",
    subtitle: "Let us know why you are leaving before the lunch break.",
    successTitle: "Early lunch check-out recorded",
    successSub: "Your early lunch departure has been saved.",
    info: "You are checking out before the scheduled lunch time. Please pick the reason that best fits.",
    confirm: "Confirm early lunch check-out",
    successBody:
      "Your reason has been saved with today's attendance. Enjoy the rest of your day!",
  },
};

/** Quick-select reasons — one tap is enough for the common cases. */
const REASON_OPTIONS = [
  "Personal Emergency",
  "Not Feeling Well",
  "Family Matter",
  "Medical Appointment",
  "Transport Issue",
  "Other",
] as const;

const OTHER = "Other";

export default function EarlyCheckoutModal({ open, onClose, onSubmit, mode = "end-of-day" }: Props) {
  const copy = COPY[mode];
  const [selected, setSelected] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [status, setStatus] = useState<"idle" | "submitting" | "success" | "error">("idle");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // Reset the form whenever the dialog is (re)opened. Done during render (the
  // React-recommended "adjust state when a prop changes" pattern) so it does not
  // trigger a cascading effect.
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setSelected(null);
      setNote("");
      setStatus("idle");
      setErrorMessage(null);
    }
  }

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const isOther = selected === OTHER;
  const submitting = status === "submitting";

  async function handleConfirm() {
    if (submitting) return;

    if (!selected) {
      setStatus("error");
      setErrorMessage("Please select a reason for checking out early.");
      return;
    }

    const trimmedNote = note.trim();
    if (isOther && !trimmedNote) {
      setStatus("error");
      setErrorMessage("Please describe your reason in the box below.");
      return;
    }

    const reason = isOther
      ? trimmedNote
      : trimmedNote
        ? `${selected} — ${trimmedNote}`
        : selected;

    setStatus("submitting");
    setErrorMessage(null);

    try {
      const result = await onSubmit(reason);
      if (result.ok) {
        setStatus("success");
      } else {
        setStatus("error");
        setErrorMessage(result.message || "Early check-out could not be recorded.");
      }
    } catch {
      setStatus("error");
      setErrorMessage("Could not reach the server. Please try again.");
    }
  }

  return (
    <div className="early-checkout-modal" role="dialog" aria-modal="true" aria-label="Early check-out">
      <button
        className="early-checkout-backdrop"
        type="button"
        onClick={onClose}
        aria-label="Close early check-out"
      />
      <div className="early-checkout-dialog">
        {/* Header */}
        <div className="early-checkout-header">
          <div className="early-checkout-header-icon">
            {status === "success" ? <CheckCircle2 size={22} /> : <LogOut size={22} />}
          </div>
          <div className="early-checkout-header-text">
            <h2 className="early-checkout-header-title">
              {status === "success" ? copy.successTitle : copy.title}
            </h2>
            <p className="early-checkout-header-sub">
              {status === "success" ? copy.successSub : copy.subtitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close early check-out"
            className="early-checkout-close"
          >
            <X size={20} />
          </button>
        </div>

        {status === "success" ? (
          <div className="early-checkout-body">
            <div className="early-checkout-success">
              <div className="early-checkout-success-icon">
                <CheckCircle2 size={40} />
              </div>
              <p className="early-checkout-success-text">{copy.successBody}</p>
              <button type="button" onClick={onClose} className="early-checkout-primary">
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="early-checkout-body">
              <div className="early-checkout-info">
                <Clock size={16} />
                <span>{copy.info}</span>
              </div>

              <fieldset className="early-checkout-fieldset" disabled={submitting}>
                <legend className="early-checkout-label">Reason</legend>
                <div className="early-checkout-reasons">
                  {REASON_OPTIONS.map((option) => {
                    const active = selected === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        className={
                          "early-checkout-reason" + (active ? " is-selected" : "")
                        }
                        aria-pressed={active}
                        onClick={() => {
                          setSelected(option);
                          if (status === "error") {
                            setStatus("idle");
                            setErrorMessage(null);
                          }
                        }}
                      >
                        <span className="early-checkout-reason-dot">
                          {active ? <Check size={12} strokeWidth={3} /> : null}
                        </span>
                        <span>{option}</span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <div className="early-checkout-note">
                <label className="early-checkout-label" htmlFor="early-checkout-note">
                  {isOther ? "Tell us more" : "Add a note (optional)"}
                </label>
                <textarea
                  id="early-checkout-note"
                  className="early-checkout-textarea"
                  value={note}
                  onChange={(event) => {
                    setNote(event.target.value);
                    if (status === "error") {
                      setStatus("idle");
                      setErrorMessage(null);
                    }
                  }}
                  placeholder={
                    isOther
                      ? "Describe why you are checking out early…"
                      : "Any extra details for your manager (optional)…"
                  }
                  maxLength={500}
                  rows={3}
                  disabled={submitting}
                />
              </div>

              {status === "error" && errorMessage && (
                <div role="alert" className="early-checkout-error">
                  <AlertCircle size={16} />
                  <span>{errorMessage}</span>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="early-checkout-footer">
              <button
                type="button"
                onClick={onClose}
                className="early-checkout-cancel"
                disabled={submitting}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleConfirm()}
                className="early-checkout-primary"
                disabled={submitting}
              >
                {submitting ? (
                  <>
                    <Loader2 size={18} className="early-checkout-spin" />
                    Recording…
                  </>
                ) : (
                  copy.confirm
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}