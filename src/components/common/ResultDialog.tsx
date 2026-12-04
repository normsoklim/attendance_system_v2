// src/components/common/ResultDialog.tsx
//
// A reusable, modern result dialog that replaces SweetAlert2.
// It shows a success / error / warning / question / info / loading state,
// plays an MP3 sound for success and error, and supports optional
// confirm + cancel + deny buttons, custom body content, an image preview,
// a validation message, and an auto-close timer with a progress bar.
//
// This is a *presentational* component. The imperative `dialog.show()`
// helper in `dialog-manager.tsx` is what most call sites should use.

"use client";

import { useEffect } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Info,
  Loader2,
  X,
  XCircle,
} from "lucide-react";
import type { ReactNode } from "react";

const successSound = "/sounds/success.mp3";
const errorSound = "/sounds/error.mp3";

export type ResultDialogType =
  | "success"
  | "error"
  | "warning"
  | "question"
  | "info"
  | "loading";

export interface ResultDialogProps {
  open: boolean;
  type: ResultDialogType;
  title?: string;
  /** Plain-text body. Ignored when `html`, `imageUrl`, or `children` are set. */
  text?: string;
  /** Raw HTML body (rendered as-is). */
  html?: string;
  /** Image URL rendered as a large preview. */
  imageUrl?: string;
  imageAlt?: string;
  /** Separate width for the inner content (e.g. wide iframes). */
  htmlWidth?: number | string;
  /** Custom React body (e.g. an input form). */
  children?: ReactNode;
  /** Red validation text shown above the buttons. */
  validationMessage?: string | null;
  showCancel?: boolean;
  showDeny?: boolean;
  confirmText?: string;
  cancelText?: string;
  denyText?: string;
  confirmColor?: string;
  cancelColor?: string;
  denyColor?: string;
  showClose?: boolean;
  allowOutsideClick?: boolean;
  /** Override the icon/spinner color (e.g. a theme CSS variable). */
  iconColor?: string;
  /** Auto-close delay in milliseconds. */
  timer?: number;
  timerProgressBar?: boolean;
  width?: number | string;
  onConfirm: () => void;
  onCancel: () => void;
  onDeny?: () => void;
  onClose: () => void;
}

const THEME: Record<
  ResultDialogType,
  { color: string; bg: string }
> = {
  success: { color: "#16a34a", bg: "#dcfce7" },
  error: { color: "#dc2626", bg: "#fee2e2" },
  warning: { color: "#d97706", bg: "#fef3c7" },
  question: { color: "#2563eb", bg: "#dbeafe" },
  info: { color: "#2563eb", bg: "#dbeafe" },
  loading: { color: "#2563eb", bg: "#dbeafe" },
};

const DEFAULT_CONFIRM = "#2563eb";
const DEFAULT_CANCEL = "#6b7280";
const DEFAULT_DENY = "#2563eb";

/** Play a short notification sound, ignoring autoplay rejections. */
function playSoundFile(src: string) {
  try {
    const audio = new Audio(src);
    audio.volume = 0.6;
    const p = audio.play();
    if (p && typeof p.catch === "function") {
      p.catch(() => {
        /* Autoplay blocked or file missing — non-fatal. */
      });
    }
  } catch {
    /* Audio unsupported — non-fatal. */
  }
}

function IconFor({ type }: { type: ResultDialogType }) {
  switch (type) {
    case "success":
      return <CheckCircle2 size={40} />;
    case "error":
      return <XCircle size={40} />;
    case "warning":
      return <AlertTriangle size={40} />;
    case "question":
      return <HelpCircle size={40} />;
    case "loading":
      return <Loader2 size={40} className="result-dialog-spin" />;
    default:
      return <Info size={40} />;
  }
}

export default function ResultDialog({
  open,
  type,
  title,
  text,
  html,
  imageUrl,
  imageAlt,
  htmlWidth,
  children,
  validationMessage,
  showCancel,
  showDeny,
  confirmText,
  cancelText,
  denyText,
  confirmColor,
  cancelColor,
  denyColor,
  showClose,
  allowOutsideClick,
  iconColor,
  timer,
  timerProgressBar,
  width,
  onConfirm,
  onCancel,
  onDeny,
  onClose,
}: ResultDialogProps) {
  const theme = THEME[type] ?? THEME.info;
  const isConfirm = type === "question";
  const confirmBg = confirmColor || (isConfirm ? DEFAULT_CONFIRM : theme.color);
  const cancelBg = cancelColor || DEFAULT_CANCEL;
  const denyBg = denyColor || DEFAULT_DENY;
  const resolvedWidth =
    typeof width === "number" ? `${width}px` : width || "420px";
  const resolvedHtmlWidth = htmlWidth
    ? typeof htmlWidth === "number"
      ? `${htmlWidth}px`
      : htmlWidth
    : undefined;

  // Play the matching sound whenever the dialog opens.
  useEffect(() => {
    if (!open) return;
    if (type === "success") playSoundFile(successSound);
    else if (type === "error" || type === "warning")
      playSoundFile(errorSound);
  }, [open, type, successSound, errorSound]);

  // Close on Escape.
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const hasBody = !!html || !!imageUrl || !!children || !!text;

  return (
    <div
      className="result-dialog-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={title || "Notification"}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && allowOutsideClick) onClose();
      }}
    >
      <style>{`
        @keyframes result-dialog-spin { to { transform: rotate(360deg); } }
        @keyframes result-dialog-timer { from { width: 100%; } to { width: 0%; } }
        @keyframes result-dialog-pop { from { opacity: 0; transform: translateY(8px) scale(.97); } to { opacity: 1; transform: translateY(0) scale(1); } }
        .result-dialog-spin { animation: result-dialog-spin 0.9s linear infinite; }
      `}</style>

      <div
        className="result-dialog-card"
        style={{
          width: resolvedWidth,
          maxWidth: "calc(100vw - 32px)",
        }}
      >
        {showClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="result-dialog-close"
          >
            <X size={18} />
          </button>
        )}

        <div
          className="result-dialog-icon"
          style={{ background: theme.bg, color: iconColor || theme.color }}
        >
          <IconFor type={type} />
        </div>

        {title && <h2 className="result-dialog-title">{title}</h2>}

        {hasBody && (
          <div
            className="result-dialog-body"
            style={resolvedHtmlWidth ? { maxWidth: resolvedHtmlWidth, marginInline: "auto" } : undefined}
          >
            {imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={imageUrl}
                alt={imageAlt || title || "Preview"}
                className="result-dialog-image"
              />
            ) : html ? (
              <div dangerouslySetInnerHTML={{ __html: html }} />
            ) : children ? (
              children
            ) : (
              <p className="result-dialog-text">{text}</p>
            )}
          </div>
        )}

        {validationMessage && (
          <p className="result-dialog-validation" role="alert">
            {validationMessage}
          </p>
        )}

        <div className="result-dialog-actions">
          {showCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="result-dialog-btn"
              style={{ background: cancelBg }}
            >
              {cancelText || "Cancel"}
            </button>
          )}
          {showDeny && onDeny && (
            <button
              type="button"
              onClick={onDeny}
              className="result-dialog-btn"
              style={{ background: denyBg }}
            >
              {denyText || "No"}
            </button>
          )}
          <button
            type="button"
            onClick={onConfirm}
            className="result-dialog-btn"
            style={{ background: confirmBg }}
            disabled={type === "loading"}
          >
            {type === "loading" ? null : confirmText || "OK"}
          </button>
        </div>

        {timerProgressBar && timer ? (
          <div className="result-dialog-timer">
            <div
              className="result-dialog-timer-bar"
              style={{
                background: confirmBg,
                animation: `result-dialog-timer ${timer}ms linear forwards`,
              }}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}