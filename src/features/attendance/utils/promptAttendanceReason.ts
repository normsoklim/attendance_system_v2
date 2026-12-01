// src/features/attendance/utils/promptAttendanceReason.ts
//
// Prompts the user for an attendance reason using the custom dialog system
// (replaces SweetAlert2). Renders a React form with quick-select suggestion
// chips and a textarea, validates that a reason was entered, and resolves to
// the trimmed reason string (or null if cancelled).

"use client";

import { createElement } from "react";
import { dialog } from "@/components/common/dialog-manager";
import type { AttendanceAction } from "@/shared/types";
import {
  ATTENDANCE_REASON_SUGGESTIONS,
  MAX_ATTENDANCE_REASON_LENGTH,
} from "@/server/modules/attendance/utils/attendanceReason";

const titleMap: Record<AttendanceAction, string> = {
  morningIn: "Morning Check-In Reason",
  lunchOut: "Lunch Check-Out Reason",
  afternoonIn: "Afternoon Check-In Reason",
  endOut: "End of Day Check-Out Reason",
};

/**
 * Build the reason-input React element. `onValueChange` reports the current
 * textarea value so the dialog's `validate` hook can read it on confirm.
 */
function ReasonForm({
  action,
  onValueChange,
}: {
  action: AttendanceAction;
  onValueChange: (value: string) => void;
}) {
  const suggestions = ATTENDANCE_REASON_SUGGESTIONS[action] ?? [];

  function setValue(value: string) {
    onValueChange(value);
    // Reflect the value in the textarea + chip states without a re-render.
    const textarea = document.querySelector<HTMLTextAreaElement>(
      "#attendance-reason-input"
    );
    if (textarea) textarea.value = value;
    document
      .querySelectorAll<HTMLButtonElement>(".att-reason-chip")
      .forEach((chip) => {
        const active = chip.textContent === value;
        chip.setAttribute("aria-pressed", String(active));
        chip.style.background = active ? "#d1fae5" : "#ffffff";
        chip.style.borderColor = active ? "#086444" : "#c4dbd0";
        chip.style.color = active ? "#065f46" : "#6a7f76";
      });
  }

  return createElement(
    "div",
    {
      style: {
        display: "flex",
        flexDirection: "column",
        gap: "0.75rem",
        textAlign: "left",
      },
    },
    createElement(
      "p",
      { style: { margin: 0, fontSize: "0.875rem", color: "#6a7f76" } },
      `Please submit your reason before you ${action}.`
    ),
    createElement("textarea", {
      id: "attendance-reason-input",
      placeholder: "Please write your reason here...",
      "aria-label": "Attendance reason",
      maxLength: MAX_ATTENDANCE_REASON_LENGTH,
      rows: 5,
      defaultValue: "",
      onInput: (event: React.FormEvent<HTMLTextAreaElement>) => {
        const value = event.currentTarget.value;
        onValueChange(value);
        document
          .querySelectorAll<HTMLButtonElement>(".att-reason-chip")
          .forEach((chip) => {
            const active = chip.textContent === value;
            chip.setAttribute("aria-pressed", String(active));
            chip.style.background = active ? "#d1fae5" : "#ffffff";
            chip.style.borderColor = active ? "#086444" : "#c4dbd0";
            chip.style.color = active ? "#065f46" : "#6a7f76";
          });
      },
      style: {
        width: "100%",
        padding: "0.65rem 0.85rem",
        border: "1.5px solid #e2e8f0",
        borderRadius: "12px",
        background: "#ffffff",
        color: "#0f1e1a",
        fontSize: "0.88rem",
        resize: "vertical",
        boxSizing: "border-box",
        fontFamily: "inherit",
      },
    }),
    createElement(
      "div",
      {
        style: {
          display: "flex",
          flexWrap: "wrap",
          gap: "0.5rem",
          marginTop: "0.25rem",
        },
      },
      suggestions.map((reason) =>
        createElement(
          "button",
          {
            key: reason,
            type: "button",
            className: "att-reason-chip",
            "aria-pressed": "false",
            onClick: () => setValue(reason),
            style: {
              padding: "0.4rem 0.8rem",
              border: "1px solid #c4dbd0",
              borderRadius: "8px",
              background: "#ffffff",
              color: "#6a7f76",
              fontSize: "0.82rem",
              cursor: "pointer",
              transition: "all 0.2s",
            },
          },
          reason
        )
      )
    )
  );
}

export async function promptAttendanceReason(
  action: AttendanceAction
): Promise<string | null> {
  let currentValue = "";

  const options: Parameters<typeof dialog.show>[0] = {
    icon: "question",
    title: titleMap[action] || "Attendance Reason",
    width: "min(600px, calc(100vw - 32px))",
    showCancelButton: true,
    showCloseButton: true,
    confirmButtonText: "Done",
    confirmButtonColor: "#086444",
    allowOutsideClick: false,
    validate: () => {
      const reason = currentValue.trim();
      if (!reason) {
        return "Please select a suggestion or write your reason.";
      }
      return null;
    },
  };

  // Attach the React form as the dialog body. Assigned via bracket notation to
  // avoid the react/no-children-prop lint rule (this is a plain options object,
  // not JSX).
  const formElement = createElement(ReasonForm, {
    action,
    onValueChange: (value: string) => {
      currentValue = value;
    },
  });
  (options as Record<string, unknown>)["children"] = formElement;

  const result = await dialog.show(options);

  if (!result.isConfirmed) return null;
  return currentValue.trim() || null;
}
