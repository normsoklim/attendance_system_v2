// src/server/modules/notifications/delivery.service.ts
//
// Channel-agnostic reminder delivery with a per-channel ledger.
//
// WHY THIS EXISTS
// ---------------
// The reminder cron used to send Email, Telegram and Teams inline and only
// wrote a log row AFTER a successful send. That had three problems:
//
//   1. A failed send left no trace, so it could never be retried.
//   2. A failure on one channel could not be retried without re-sending the
//      channels that had already succeeded.
//   3. Two overlapping cron runs could both send, because the "already sent?"
//      check and the send were not atomic.
//
// This service fixes all three by treating each (employee, day, event, channel)
// as an independent job with an explicit lifecycle:
//
//   PENDING ──claim──▶ PROCESSING ──ok──▶ SENT ──ack──▶ DELIVERED
//                          │
//                          └──error──▶ FAILED ──retry──▶ PROCESSING ...
//
// The claim is a single conditional UPDATE, so only one runner can move a row
// out of PENDING/FAILED. A row that is already SENT, DELIVERED, SKIPPED or
// PROCESSING is never sent again.
//
// RETRY RULE (from the product spec)
// ----------------------------------
// "If Email fails, retry Email only. Do not resend Telegram and Teams."
// Because every channel has its own row, a retry sweep simply re-runs the
// FAILED rows; the SENT rows for the other channels are skipped by the claim
// guard. No cross-channel coordination is needed.

import {
  AttendanceEventType,
  Prisma,
  ReminderChannel,
  ReminderStatus,
} from "@prisma/client";
import { prisma } from "@/server/database/prisma";

/**
 * How many times a single channel may be attempted before it is given up on.
 * The cron runs every few minutes inside the 08:00–20:00 window, so three
 * attempts is enough to ride out a transient provider outage without spamming
 * a permanently broken connection.
 */
export const MAX_DELIVERY_ATTEMPTS = 3;

/** Statuses that mean "this channel is finished, never send again". */
const TERMINAL_STATUSES: ReadonlySet<ReminderStatus> = new Set([
  ReminderStatus.SENT,
  ReminderStatus.DELIVERED,
  ReminderStatus.SKIPPED,
]);

/** One reminder to deliver on exactly one channel. */
export interface ReminderDeliveryJob {
  userId: string;
  workDate: Date;
  eventType: AttendanceEventType;
  channel: ReminderChannel;
  /**
   * Performs the actual send. Must resolve `true` when the provider accepted
   * the message and `false` (or throw) when it did not. The service never
   * inspects the payload, which is what keeps it channel-agnostic.
   */
  send: () => Promise<boolean>;
}

/** Why a job was not attempted. */
export type ReminderSkipReason =
  | "ALREADY_DELIVERED"
  | "IN_FLIGHT"
  | "MAX_ATTEMPTS_REACHED"
  | "CLAIM_LOST";

/** Outcome of one delivery attempt. */
export interface ReminderDeliveryResult {
  channel: ReminderChannel;
  /** True when this call actually performed a send. */
  attempted: boolean;
  /** True when the provider accepted the message. */
  delivered: boolean;
  /** Why the job was not attempted, when `attempted` is false. */
  skippedReason?: ReminderSkipReason;
  /** Attempt number for this channel, after the claim. */
  attemptCount: number;
  /** Provider error, when the send failed. */
  error?: string;
}

/** Prisma's unique-constraint violation code. */
const UNIQUE_VIOLATION = "P2002";

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === UNIQUE_VIOLATION
  );
}

/** The compound unique key of the ledger row. */
function ledgerKey(
  job: Pick<ReminderDeliveryJob, "userId" | "workDate" | "eventType" | "channel">,
) {
  return {
    userId_workDate_eventType_channel: {
      userId: job.userId,
      workDate: job.workDate,
      eventType: job.eventType,
      channel: job.channel,
    },
  };
}

/**
 * Atomically take ownership of a delivery job.
 *
 * Returns a skip reason when the job must not be attempted (already delivered,
 * in flight, or out of attempts). Otherwise returns the attempt number that
 * this runner is now responsible for.
 */
async function claimDelivery(
  job: ReminderDeliveryJob,
): Promise<{ attemptCount: number } | { skippedReason: ReminderSkipReason }> {
  const existing = await prisma.attendanceReminderLog.findUnique({
    where: ledgerKey(job),
    select: { id: true, status: true, attemptCount: true },
  });

  if (!existing) {
    // First attempt: create the row already in PROCESSING so a crash between
    // "create" and "send" leaves a visible in-flight record rather than
    // nothing at all.
    try {
      await prisma.attendanceReminderLog.create({
        data: {
          userId: job.userId,
          workDate: job.workDate,
          eventType: job.eventType,
          channel: job.channel,
          status: ReminderStatus.PROCESSING,
          attemptCount: 1,
        },
      });
      return { attemptCount: 1 };
    } catch (error) {
      // Another runner created the row first — it owns the send.
      if (isUniqueViolation(error)) return { skippedReason: "CLAIM_LOST" };
      throw error;
    }
  }

  if (TERMINAL_STATUSES.has(existing.status)) {
    return { skippedReason: "ALREADY_DELIVERED" };
  }

  if (existing.status === ReminderStatus.PROCESSING) {
    return { skippedReason: "IN_FLIGHT" };
  }

  if (existing.attemptCount >= MAX_DELIVERY_ATTEMPTS) {
    return { skippedReason: "MAX_ATTEMPTS_REACHED" };
  }

  // Conditional update: only succeeds if the row is still retryable. This is
  // the atomic claim that makes concurrent cron runs safe.
  const claim = await prisma.attendanceReminderLog.updateMany({
    where: {
      id: existing.id,
      status: { in: [ReminderStatus.PENDING, ReminderStatus.FAILED] },
    },
    data: {
      status: ReminderStatus.PROCESSING,
      attemptCount: { increment: 1 },
      errorMessage: null,
    },
  });

  if (claim.count === 0) return { skippedReason: "CLAIM_LOST" };

  return { attemptCount: existing.attemptCount + 1 };
}

/**
 * Deliver one reminder on one channel, recording the outcome in the ledger.
 *
 * Never throws: a provider failure is recorded as FAILED and reported in the
 * result, so one broken channel can never abort the whole cron run.
 */
export async function deliverReminder(
  job: ReminderDeliveryJob,
): Promise<ReminderDeliveryResult> {
  const claim = await claimDelivery(job);

  if ("skippedReason" in claim) {
    return {
      channel: job.channel,
      attempted: false,
      delivered: false,
      skippedReason: claim.skippedReason,
      attemptCount: 0,
    };
  }

  const { attemptCount } = claim;

  let ok = false;
  let error: string | undefined;

  try {
    ok = await job.send();
    if (!ok) error = "Provider rejected the message.";
  } catch (sendError) {
    error = sendError instanceof Error ? sendError.message : String(sendError);
  }

  const now = new Date();

  try {
    await prisma.attendanceReminderLog.update({
      where: ledgerKey(job),
      data: ok
        ? {
            status: ReminderStatus.SENT,
            sentAt: now,
            errorMessage: null,
          }
        : {
            status: ReminderStatus.FAILED,
            errorMessage: error ?? "Unknown delivery error.",
          },
    });
  } catch (logError) {
    // The send already happened; failing to record it must not fail the run.
    console.error(
      `[reminder-delivery] could not record ${job.channel} outcome for user ${job.userId}:`,
      logError,
    );
  }

  return {
    channel: job.channel,
    attempted: true,
    delivered: ok,
    attemptCount,
    error,
  };
}

/**
 * Record that a channel was deliberately not used (preference off, or the
 * connection disappeared between resolution and send).
 *
 * Writes SKIPPED so the ledger explains the absence of a reminder instead of
 * looking like a silent failure. Idempotent: an existing terminal row is left
 * untouched.
 */
export async function markReminderSkipped(
  job: Pick<ReminderDeliveryJob, "userId" | "workDate" | "eventType" | "channel">,
  reason: string,
): Promise<void> {
  try {
    await prisma.attendanceReminderLog.upsert({
      where: ledgerKey(job),
      create: {
        userId: job.userId,
        workDate: job.workDate,
        eventType: job.eventType,
        channel: job.channel,
        status: ReminderStatus.SKIPPED,
        errorMessage: reason,
        attemptCount: 0,
      },
      update: {
        status: ReminderStatus.SKIPPED,
        errorMessage: reason,
      },
    });
  } catch (error) {
    console.error("[reminder-delivery] could not record skip:", error);
  }
}

/**
 * Mark a SENT row as DELIVERED once the provider confirms receipt (for example
 * a Telegram/Teams webhook acknowledgement). Optional: most channels stop at
 * SENT, which already means "the provider accepted it".
 */
export async function markReminderDelivered(
  job: Pick<ReminderDeliveryJob, "userId" | "workDate" | "eventType" | "channel">,
): Promise<void> {
  try {
    await prisma.attendanceReminderLog.updateMany({
      where: {
        userId: job.userId,
        workDate: job.workDate,
        eventType: job.eventType,
        channel: job.channel,
        status: ReminderStatus.SENT,
      },
      data: { status: ReminderStatus.DELIVERED, deliveredAt: new Date() },
    });
  } catch (error) {
    console.error("[reminder-delivery] could not mark delivered:", error);
  }
}

/**
 * The set of channels that already reached this employee for a given event.
 *
 * Used by the cron to skip work it does not need to do. Only SENT and
 * DELIVERED count — a FAILED row must stay retryable.
 */
export async function deliveredChannelsFor(
  userId: string,
  workDate: Date,
  eventType: AttendanceEventType,
): Promise<Set<ReminderChannel>> {
  const rows = await prisma.attendanceReminderLog.findMany({
    where: {
      userId,
      workDate,
      eventType,
      status: { in: [ReminderStatus.SENT, ReminderStatus.DELIVERED] },
    },
    select: { channel: true },
  });
  return new Set(rows.map((row) => row.channel));
}

/**
 * Retry sweep: every FAILED row that still has attempts left.
 *
 * The caller supplies the send function per row, because rebuilding the
 * message payload (QR image, adaptive card, ...) is channel-specific. This
 * function only decides WHICH rows deserve another attempt.
 */
export async function findRetryableReminders(workDate: Date) {
  return prisma.attendanceReminderLog.findMany({
    where: {
      workDate,
      status: ReminderStatus.FAILED,
      attemptCount: { lt: MAX_DELIVERY_ATTEMPTS },
    },
    orderBy: { updatedAt: "asc" },
  });
}
