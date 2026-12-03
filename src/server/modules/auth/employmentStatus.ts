// src/server/modules/auth/employmentStatus.ts
import "server-only";
import type { EmployeeStatus } from "@prisma/client";

/**
 * Employment-status gate for authentication.
 *
 * Users whose employment is not active (on_leave, suspended, resigned,
 * terminated or retired) must not be able to establish a new session through
 * any login method (password, Google, Telegram or face). This helper
 * centralises that rule so every login path returns a consistent message.
 */
export const LOGIN_BLOCKED_MESSAGE =
  "This account is no longer active. Please contact your administrator.";

/**
 * Returns true when the given employment status must be prevented from logging
 * in. Only `active` accounts may authenticate; every other lifecycle state
 * (`on_leave`, `suspended`, `resigned`, `terminated`, `retired`) is blocked.
 */
export function isLoginBlockedByStatus(status: EmployeeStatus | null | undefined): boolean {
  if (!status) return false;
  return status !== "active";
}

/**
 * Convenience wrapper: returns the user-facing block message when the status is
 * blocked, otherwise `null`.
 */
export function loginBlockedMessage(
  status: EmployeeStatus | null | undefined,
): string | null {
  return isLoginBlockedByStatus(status) ? LOGIN_BLOCKED_MESSAGE : null;
}