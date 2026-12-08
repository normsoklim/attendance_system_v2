// src/server/integrations/telegram/telegram.types.ts
import type { AttendanceAction, AttendanceLocation } from "@/shared/types";

/**
 * How the attendance event was captured. Rendered as a quiet footer line so the
 * reader instantly knows whether it was a face scan, GPS, QR, etc.
 */
export type AttendanceSource = "face" | "gps" | "quick" | "qr" | "manual" | "auto";

export type AttendanceTelegramMessage = {
  action: AttendanceAction;
  staffName: string;
  time?: string;
  date?: string;
  status?: string;
  note?: string;
  reason?: string;
  location?: AttendanceLocation;
  /** Capture channel shown in the footer. */
  source?: AttendanceSource;
};

export type CorrectionTelegramMessage = {
  /** Correction request id, used to build the Approve / Reject inline buttons. */
  id?: string;
  staffName: string;
  date: string;
  requestedCheckIn?: string;
  requestedLunchOut?: string;
  requestedAfternoonIn?: string;
  requestedCheckOut?: string;
  reason: string;
  /**
   * Review outcome. When present the message is rendered as a decision
   * (approved / rejected) instead of a pending request.
   */
  status?: "approved" | "rejected";
  /** Name (or role) of the boss / HR who reviewed the request. */
  reviewedBy?: string;
  /** Optional note left by the reviewer. */
  managerComment?: string;
};

export type PermissionTelegramMessage = {
  /** Leave request id, used to build the Approve / Reject inline buttons. */
  id?: string;
  staffName: string;
  leaveType: string;
  days: number;
  fromDate: string;
  toDate: string;
  returnDate?: string;
  reason: string;
  /** URL of the uploaded document (e.g. hospital certificate for sick leave). */
  documentUrl?: string;
  /**
   * Review outcome. When present the message is rendered as a decision
   * (approved / rejected) instead of a pending request.
   */
  status?: "approved" | "rejected";
  /** Name (or role) of the boss / HR who reviewed the request. */
  reviewedBy?: string;
  /** Optional note left by the reviewer. */
  managerComment?: string;
};
