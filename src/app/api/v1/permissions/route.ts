// src/app/api/v1/permissions/route.ts

import { v2 as cloudinary } from "cloudinary";
import {
  AttendanceSessionStatus,
  AttendanceStatus,
  CheckoutSource,
  RoleName,
} from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import {
  addDaysIso,
  dateInCambodia,
  dateOnly,
  publicPermission,
  toClientLeaveType,
  toPrismaLeaveStatus,
  toPrismaLeaveType,
  VALID_LEAVE_TYPES,
  VALID_PERMISSION_DAYS,
} from "@/server/modules/permissions/permissionData";
import { listCorrections } from "@/server/modules/attendance-corrections/correctionData";
import { WORK_RULES } from "@/server/modules/attendance/utils/attendanceData";
import { sendPermissionAlert, sendPermissionReviewAlert } from "@/server/integrations/notifications";
import { sendPermissionReviewEmail } from "@/server/modules/auth/emailService";
import type { LeaveType, PermissionStatus } from "@/shared/types";
import { checkSupportingDocumentUpload } from "@/shared/security/file-signature";

export const dynamic = "force-dynamic";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

function jsonError(message: string, status = 400) {
  return Response.json({ message }, { status });
}

function isIsoDate(value?: string) {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(dateInCambodia(value).getTime());
}

function normalizeEmployeeType(value?: string | null) {
  return value === "intern" || value === "probation" || value === "regular" ? value : "regular";
}

function getUserRoleName(user: { userRoles: { role: { name: RoleName } }[] } | null): RoleName | null {
  return user?.userRoles?.[0]?.role?.name ?? null;
}

function publicAttendanceStatus(status: string) {
  return status === "JOINED_EVENT" ? "joined event" : status.toLowerCase();
}

async function uploadDocument(file: File, staffId: string) {
  if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_KEY || !process.env.CLOUDINARY_API_SECRET) {
    throw new Error("Cloudinary is not configured. Add CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.");
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  // Validate the actual document content (magic bytes + size), not the
  // browser-supplied filename/MIME type, before uploading. Hospital
  // certificates may be a photo (JPG/PNG/WebP/GIF) or a scanned PDF/Office doc.
  const check = checkSupportingDocumentUpload(buffer, file.size);
  if (check.status === "error") {
    throw new Error(check.reason);
  }
  const dataUri = `data:${check.mime};base64,${buffer.toString("base64")}`;
  // Use "raw" resource type for non-image documents (PDF, Office) so Cloudinary
  // delivers them via /raw/upload/ instead of /image/upload/. The latter can
  // return 401 ACL failure for PDFs on restricted accounts.
  const resourceType = check.mime.startsWith("image/") ? "image" : "raw";
  const result = await cloudinary.uploader.upload(dataUri, {
    folder: "permission-documents",
    public_id: `permission-${staffId}-${Date.now()}`,
    resource_type: resourceType,
  });
  return result.secure_url;
}

async function publicSnapshot() {
  const [users, records, permissions, corrections] = await Promise.all([
    prisma.user.findMany({
      include: { department: true, profile: true, userRoles: { include: { role: true } } },
      orderBy: { createdAt: "asc" },
    }),
    prisma.attendance.findMany({ orderBy: { createdAt: "desc" } }),
    prisma.leaveRequest.findMany({ orderBy: { createdAt: "desc" } }),
    listCorrections(),
  ]);

  return {
    users: [],
    profiles: users.map((user) => {
      const userRoleName = getUserRoleName(user);
      const isIntern =
        userRoleName === RoleName.INTERNSHIP ||
        user.profile?.employeeType === "intern" ||
        user.profile?.position === "Internship";
      return ({
        userId: user.id,
        name: user.profile?.name || user.name,
        role: userRoleName === RoleName.ADMIN ? "boss" : userRoleName === RoleName.HR ? "hr" : isIntern ? "intern" : userRoleName === RoleName.NOT_YET_ROLE ? "not_yet_role" : "staff",
        photoUrl: user.profile?.photoUrl || undefined,
        email: user.profile?.email || undefined,
        phone: user.profile?.phone || user.phone || undefined,
        gender: user.profile?.gender || undefined,
        dateOfBirth: user.profile?.dateOfBirth || undefined,
        address: user.profile?.address || undefined,
        position: user.profile?.position || undefined,
        employeeType: normalizeEmployeeType(user.profile?.employeeType),
        workSchedule: user.profile?.workSchedule || "NORMAL",
        bio: user.profile?.bio || undefined,
      });
    }),
    staff: users
      .filter((user) => {
        const userRoleName = getUserRoleName(user);
        return userRoleName === RoleName.STAFF || userRoleName === RoleName.HR || userRoleName === RoleName.NOT_YET_ROLE || userRoleName === RoleName.INTERNSHIP;
      })
      .map((user) => {
        const userRoleName = getUserRoleName(user);
        const isIntern =
          userRoleName === RoleName.INTERNSHIP ||
          normalizeEmployeeType(user.profile?.employeeType) === "intern" ||
          user.profile?.position === "Internship";
        return ({
          id: user.id,
          name: user.profile?.name || user.name,
          appRole: userRoleName === RoleName.HR ? "hr" : isIntern ? "intern" : "staff",
          role: isIntern ? "Internship" : user.profile?.position || (userRoleName === RoleName.HR ? "Admin" : userRoleName === RoleName.NOT_YET_ROLE ? "Not yet role" : "Staff"),
          department: user.department?.name || (userRoleName === RoleName.HR ? "Administration" : "General"),
          cardId: user.id.slice(-8).toUpperCase(),
          employeeType: normalizeEmployeeType(user.profile?.employeeType),
          workSchedule: user.profile?.workSchedule || "NORMAL",
          joinDate: user.createdAt.toISOString().slice(0, 10),
          photoUrl: user.profile?.photoUrl || undefined,
          email: user.profile?.email || undefined,
          phone: user.profile?.phone || user.phone || undefined,
          gender: user.profile?.gender || undefined,
          dateOfBirth: user.profile?.dateOfBirth || undefined,
          address: user.profile?.address || undefined,
        });
      }),
    records: records.map((record) => ({
      id: record.id,
      staffId: record.userId,
      date: record.createdAt.toISOString().slice(0, 10),
      checkIn: record.morningIn?.toISOString(),
      checkOut: record.endOut?.toISOString(),
      status: publicAttendanceStatus(record.status),
      note: record.note || "",
    })),
    permissions: permissions.map(publicPermission),
    corrections,
    workRules: WORK_RULES,
  };
}

export async function GET() {
  try {
    const permissions = await prisma.leaveRequest.findMany({
      include: { user: { include: { profile: true } } },
      orderBy: { createdAt: "desc" },
    });
    return Response.json(
      permissions.map((item) =>
        publicPermission({ ...item, staffName: item.user.profile?.name || item.user.name }),
      ),
    );
  } catch (error) {
    console.error("[permissions] GET failed:", error);
    return jsonError("Could not load permission requests.", 500);
  }
}

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get("content-type") || "";

    let staffId: string | undefined;
    let days: number | undefined;
    let fromDate: string | undefined;
    let toDate: string | undefined;
    let returnDate: string | undefined;
    let leaveType: LeaveType | undefined;
    let reason: string | undefined;
    let requesterEmail: string | undefined;
    let documentUrl: string | undefined;

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      staffId = String(formData.get("staffId") || "").trim();
      days = formData.get("days") ? Number(formData.get("days")) : undefined;
      fromDate = String(formData.get("fromDate") || "").trim();
      toDate = String(formData.get("toDate") || "").trim() || undefined;
      returnDate = String(formData.get("returnDate") || "").trim() || undefined;
      leaveType = String(formData.get("leaveType") || "").trim() as LeaveType;
      reason = String(formData.get("reason") || "").trim();
      requesterEmail = String(formData.get("requesterEmail") || "").trim() || undefined;

      const docFile = formData.get("document") as File | null;
      if (docFile && docFile.size > 0) {
        if (docFile.size > 5 * 1024 * 1024) return jsonError("Document file size must be less than 5MB.");
        documentUrl = await uploadDocument(docFile, staffId || "unknown");
      }
    } else {
      const body = await request.json();
      staffId = String(body.staffId || "").trim();
      days = Number(body.days);
      fromDate = String(body.fromDate || "").trim();
      toDate = String(body.toDate || "").trim() || undefined;
      returnDate = String(body.returnDate || "").trim() || undefined;
      leaveType = String(body.leaveType || "").trim() as LeaveType;
      reason = String(body.reason || "").trim();
      requesterEmail = String(body.requesterEmail || "").trim() || undefined;
    }

    if (!staffId) return jsonError("Staff is required.");
    if (!days || !VALID_PERMISSION_DAYS.includes(days as (typeof VALID_PERMISSION_DAYS)[number])) {
      return jsonError("Permission request is limited to 0.5, 1, 1.5, 2, 3, 4, or 5 days.");
    }
    if (!leaveType || !VALID_LEAVE_TYPES.includes(leaveType)) return jsonError("Valid leave type is required.");
    if (!isIsoDate(fromDate)) return jsonError("From date is required.");
    if (toDate && !isIsoDate(toDate)) return jsonError("To date is invalid.");
    if (returnDate && !isIsoDate(returnDate)) return jsonError("Return date is invalid.");
    if (toDate && fromDate && dateInCambodia(toDate) < dateInCambodia(fromDate)) {
      return jsonError("To date cannot be before from date.");
    }
    if (returnDate && fromDate && dateInCambodia(returnDate) < dateInCambodia(fromDate)) {
      return jsonError("Return date cannot be before from date.");
    }
    if (returnDate && toDate && dateInCambodia(returnDate) < dateInCambodia(toDate)) {
      return jsonError("Return date cannot be before to date.");
    }
    if (!reason || reason.length < 3) return jsonError("Reason is required.");
    if (leaveType === "sick" && !documentUrl) {
      return jsonError("Hospital certificate or medical document is required for sick leave.");
    }

    const staff = await prisma.user.findUnique({
      where: { id: staffId },
      include: { profile: true, userRoles: { include: { role: true } } },
    });
    if (!staff) return jsonError("Staff not found.", 404);
    const staffRoleName = getUserRoleName(staff);
    if (
      staffRoleName !== RoleName.STAFF &&
      staffRoleName !== RoleName.HR &&
      staffRoleName !== RoleName.ADMIN &&
      staffRoleName !== RoleName.SUPER_ADMIN &&
      staffRoleName !== RoleName.INTERNSHIP
    ) {
      return jsonError("Only staff, HR, admin, super admin and intern can request permission.", 403);
    }

    const finalToDate = toDate || returnDate || addDaysIso(fromDate!, Math.ceil(days) - 1);
    const requestItem = await prisma.leaveRequest.create({
      data: {
        userId: staffId,
        days,
        startDate: dateInCambodia(fromDate!),
        endDate: dateInCambodia(finalToDate),
        returnDate: returnDate ? dateInCambodia(returnDate) : undefined,
        type: toPrismaLeaveType(leaveType),
        reason,
        requesterEmail,
        documentUrl,
      },
    });

    // Notify Telegram + Teams (best-effort — never fail the save if a channel is
    // down). The leave-bot only polls for the button taps and does NOT post the
    // alert (EXTERNAL_SEND_ALERTS=0), so this is the single permission message.
    try {
      await sendPermissionAlert({
        id: requestItem.id,
        staffName: staff.profile?.name || staff.name,
        leaveType,
        days,
        fromDate: fromDate!,
        toDate: finalToDate,
        returnDate,
        reason,
        documentUrl,
      });
    } catch (notifyError) {
      console.error("[permissions] notification failed:", notifyError);
    }

    return Response.json({ permission: publicPermission(requestItem), snapshot: await publicSnapshot() });
  } catch (error) {
    console.error("[permissions] POST failed:", error);
    const message = error instanceof Error ? error.message : "Permission request failed.";
    return jsonError(message, 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const body = (await request.json()) as {
      id?: string;
      status?: PermissionStatus;
      actorRole?: string;
      actorName?: string;
      managerComment?: string;
      action?: "approve-reject" | "mark-read";
      ids?: string[];
    };

    if (body.action === "mark-read") {
      const ids = body.ids?.filter(Boolean) || [];
      if (ids.length === 0) return Response.json({ snapshot: await publicSnapshot() });

      await prisma.leaveRequest.updateMany({
        where: { id: { in: ids }, readAt: null },
        data: { readAt: new Date() },
      });
      return Response.json({ snapshot: await publicSnapshot() });
    }

    if (
      body.actorRole !== "boss" &&
      body.actorRole !== "hr" &&
      body.actorRole !== "admin" &&
      body.actorRole !== "super_admin"
    ) {
      return jsonError("Only boss, HR, admin or super admin role can approve or reject permission.", 403);
    }

    if (!body.id || !body.status || !["approved", "rejected", "pending"].includes(body.status)) {
      return jsonError("Valid permission id and status are required.");
    }

    const existing = await prisma.leaveRequest.findUnique({ where: { id: body.id } });
    if (!existing) return jsonError("Permission request not found.", 404);

    await prisma.leaveRequest.update({
      where: { id: body.id },
      data: {
        status: toPrismaLeaveStatus(body.status),
        managerComment: body.managerComment?.trim() || null,
        reviewedBy: body.actorName || body.actorRole,
        reviewedAt: new Date(),
        readAt: existing.readAt || new Date(),
      },
    });

    // When a permission is approved, mark the attendance records for the
    // approved date range as ON_LEAVE so the attendance screen shows
    // "On Leave" instead of "Absent" for those days.
    if (body.status === "approved") {
      const fromStr = dateOnly(existing.startDate);
      const toStr = dateOnly(existing.endDate);
      const dates: string[] = [];
      let cursor = dateInCambodia(fromStr);
      const end = dateInCambodia(toStr);
      while (cursor <= end) {
        dates.push(dateOnly(cursor));
        cursor.setDate(cursor.getDate() + 1);
      }
      // An approved leave day is an excused day: no session is expected, so the
      // four session statuses are NOT_ELIGIBLE and the 8-hour requirement does
      // not apply. Writing them explicitly keeps the derived columns consistent
      // with the ON_LEAVE daily status instead of leaving the schema defaults
      // (all PENDING) behind.
      const onLeaveDerived = {
        morningStatus: AttendanceSessionStatus.NOT_ELIGIBLE,
        lunchStatus: AttendanceSessionStatus.NOT_ELIGIBLE,
        afternoonStatus: AttendanceSessionStatus.NOT_ELIGIBLE,
        eveningStatus: AttendanceSessionStatus.NOT_ELIGIBLE,
        totalWorkedMinutes: 0,
        shortHoursMinutes: 0,
        isWorkdayComplete: false,
        checkoutSource: CheckoutSource.MANUAL,
      };

      for (const dateStr of dates) {
        const workDate = dateInCambodia(dateStr);
        await prisma.attendance.upsert({
          where: {
            userId_workDate: {
              userId: existing.userId,
              workDate,
            },
          },
          update: {
            status: AttendanceStatus.ON_LEAVE,
            ...onLeaveDerived,
          },
          create: {
            userId: existing.userId,
            workDate,
            status: AttendanceStatus.ON_LEAVE,
            ...onLeaveDerived,
          },
        });
      }
    }

    // Notify Telegram + Teams + email of the review outcome (approved / rejected).
    if (body.status === "approved" || body.status === "rejected") {
      try {
        const reviewed = await prisma.leaveRequest.findUnique({
          where: { id: body.id },
          include: { user: { include: { profile: true } } },
        });
        if (reviewed) {
          const staffName = reviewed.user.profile?.name || reviewed.user.name;
          const leaveType = toClientLeaveType(reviewed.type);
          const fromDate = dateOnly(reviewed.startDate);
          const toDate = dateOnly(reviewed.endDate);
          const returnDate = reviewed.returnDate ? dateOnly(reviewed.returnDate) : undefined;
          const reviewedBy = body.actorName || body.actorRole || "HR/Boss";
          const managerComment = body.managerComment?.trim() || undefined;

          await sendPermissionReviewAlert({
            staffName,
            leaveType,
            days: reviewed.days,
            fromDate,
            toDate,
            returnDate,
            reason: reviewed.reason,
            status: body.status,
            reviewedBy,
            managerComment,
          });

          // Automatically email the employee their approval/rejection decision.
          const recipientEmail =
            reviewed.requesterEmail ||
            reviewed.user.profile?.email ||
            reviewed.user.email ||
            "";
          if (recipientEmail) {
            const emailResult = await sendPermissionReviewEmail({
              to: recipientEmail,
              staffName,
              leaveType,
              days: reviewed.days,
              fromDate,
              toDate,
              returnDate,
              reason: reviewed.reason,
              status: body.status,
              reviewedBy,
              managerComment,
            });
            if (!emailResult.success) {
              console.error("[permissions] review email failed:", emailResult.error);
            }
          }
        }
      } catch (notifyError) {
        console.error("[permissions] review notification failed:", notifyError);
      }
    }

    return Response.json({ snapshot: await publicSnapshot() });
  } catch (error) {
    console.error("[permissions] PATCH failed:", error);
    const message = error instanceof Error ? error.message : "Permission update failed.";
    return jsonError(message, 500);
  }
}
