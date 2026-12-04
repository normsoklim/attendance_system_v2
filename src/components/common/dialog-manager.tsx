// src/components/common/dialog-manager.tsx
//
// Imperative dialog manager — a small, dependency-free replacement for the
// SweetAlert2 API surface this project actually uses.
//
// It exposes a `dialog.show(options)` that returns a promise resolving to
// `{ isConfirmed, value }`, plus `dialog.close()`. A single host component
// (`<DialogHost />`) must be mounted once near the app root (it is added in
// `src/app/providers.tsx`). Call sites can then `await dialog.show({...})`
// from anywhere — event handlers, async flows, even non-React modules — which
// mirrors how `Swal.fire(...)` was used before.
//
// Sounds: success plays /lib/sound/success.mp3, error + warning play
// /lib/sound/error.mp3 (handled inside ResultDialog).

"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import ResultDialog from "./ResultDialog";
import type { ResultDialogType } from "./ResultDialog";

export interface DialogOptions {
  /** Visual + audio theme. `warning` maps to the error sound. */
  icon?: ResultDialogType;
  title?: string;
  /** Plain-text body. */
  text?: string;
  /** Raw HTML body (rendered as-is). */
  html?: string;
  /** Image URL rendered as a large preview (replaces SweetAlert's imageUrl). */
  imageUrl?: string;
  imageAlt?: string;
  /** Custom React body (e.g. an input form). */
  children?: ReactNode;
  showCancelButton?: boolean;
  /** Third "deny" button (e.g. Outlook) — resolves with `isDenied: true`. */
  showDenyButton?: boolean;
  confirmButtonText?: string;
  cancelButtonText?: string;
  denyButtonText?: string;
  confirmButtonColor?: string;
  cancelButtonColor?: string;
  denyButtonColor?: string;
  showCloseButton?: boolean;
  allowOutsideClick?: boolean;
  /** Override the icon/spinner color (e.g. a theme CSS variable). */
  iconColor?: string;
  /** Auto-close delay in milliseconds. */
  timer?: number;
  timerProgressBar?: boolean;
  width?: number | string;
  /** Separate width for the inner content (e.g. wide iframes). */
  htmlWidth?: number | string;
  /**
   * Validation hook run on confirm. Return a string to block closing and show
   * it as a validation message, or `false`/`null`/`""` to allow closing.
   */
  validate?: () => string | false | null | undefined;
}

export interface DialogResult {
  isConfirmed: boolean;
  /** True when the third ("deny") button was clicked. */
  isDenied?: boolean;
  /** Value returned by `validate` when it returns a non-empty string. */
  value?: string;
}

interface ActiveDialog extends DialogOptions {
  id: number;
  resolve: (result: DialogResult) => void;
}

// Module-level singleton state + subscriber. This lets non-React code call
// `dialog.show()` just like `Swal.fire()`.
let activeDialog: ActiveDialog | null = null;
let nextId = 1;
const listeners = new Set<(dialog: ActiveDialog | null) => void>();

function emit() {
  for (const listener of listeners) listener(activeDialog);
}

export const dialog = {
  show(options: DialogOptions): Promise<DialogResult> {
    // Only one dialog at a time — resolve any previous one as dismissed.
    if (activeDialog) {
      activeDialog.resolve({ isConfirmed: false });
    }
    return new Promise<DialogResult>((resolve) => {
      activeDialog = { ...options, id: nextId++, resolve };
      emit();
    });
  },
  close(): void {
    if (!activeDialog) return;
    const current = activeDialog;
    activeDialog = null;
    current.resolve({ isConfirmed: false });
    emit();
  },
};

function settle(result: DialogResult) {
  if (!activeDialog) return;
  const current = activeDialog;
  activeDialog = null;
  current.resolve(result);
  emit();
}

/**
 * Mount once near the app root. Renders the active dialog (if any).
 */
export function DialogHost() {
  const [current, setCurrent] = useState<ActiveDialog | null>(activeDialog);
  const [validation, setValidation] = useState<string | null>(null);

  useEffect(() => {
    const listener = (dialogState: ActiveDialog | null) => {
      setCurrent(dialogState);
      setValidation(null);
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  // Auto-close timer.
  useEffect(() => {
    if (!current || !current.timer) return;
    const id = current.id;
    const handle = setTimeout(() => {
      if (activeDialog && activeDialog.id === id) {
        settle({ isConfirmed: false });
      }
    }, current.timer);
    return () => clearTimeout(handle);
  }, [current]);

  if (!current) return null;

  const handleConfirm = () => {
    if (current.validate) {
      const message = current.validate();
      if (typeof message === "string" && message.length > 0) {
        setValidation(message);
        return;
      }
    }
    settle({ isConfirmed: true });
  };

  return (
    <ResultDialog
      key={current.id}
      open
      type={current.icon || "info"}
      title={current.title}
      text={current.text}
      html={current.html}
      imageUrl={current.imageUrl}
      imageAlt={current.imageAlt}
      htmlWidth={current.htmlWidth}
      validationMessage={validation}
      showCancel={current.showCancelButton}
      showDeny={current.showDenyButton}
      confirmText={current.confirmButtonText}
      cancelText={current.cancelButtonText}
      denyText={current.denyButtonText}
      confirmColor={current.confirmButtonColor}
      cancelColor={current.cancelButtonColor}
      denyColor={current.denyButtonColor}
      showClose={current.showCloseButton}
      allowOutsideClick={current.allowOutsideClick}
      iconColor={current.iconColor}
      timer={current.timer}
      timerProgressBar={current.timerProgressBar}
      width={current.width}
      onConfirm={handleConfirm}
      onCancel={() => settle({ isConfirmed: false })}
      onDeny={() => settle({ isConfirmed: false, isDenied: true })}
      onClose={() => settle({ isConfirmed: false })}
    >
      {current.children}
    </ResultDialog>
  );
}