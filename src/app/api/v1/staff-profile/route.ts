// src/app/api/v1/staff-profile/route.ts

import { NextRequest, NextResponse } from "next/server";
import { RoleName, WorkSchedule } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { v2 as cloudinary } from "cloudinary";
import type { EmployeeType, EmploymentStatus } from "@/shared/types";
import { checkImageUpload } from "@/shared/security/file-signature";

export const dynamic = "force-dynamic";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});


function normalizeEmployeeType(value?: string | null): EmployeeType {
  return value === "intern" || value === "probation" || value === "regular" ? value : "regular";
}

function normalizeWorkSchedule(value?: string | null): WorkSchedule {
  return value === "MORNING_SHIFT" ||
    value === "AFTERNOON_SHIFT" ||
    value === "EARLY" ||
    value === "NORMAL"
    ? (value as WorkSchedule)
    : WorkSchedule.NORMAL;
}

const EMPLOYMENT_STATUSES = ["active", "on_leave", "suspended", "resigned", "terminated", "retired"] as const;
function normalizeEmploymentStatus(value?: string | null): EmploymentStatus {
  return EMPLOYMENT_STATUSES.includes(value as (typeof EMPLOYMENT_STATUSES)[number])
    ? (value as EmploymentStatus)
    : "active";
}

function isCloudinaryConfigured(): boolean {
  return Boolean(
    process.env.CLOUDINARY_CLOUD_NAME &&
    process.env.CLOUDINARY_API_KEY &&
    process.env.CLOUDINARY_API_SECRET
  );
}

function getUserRoleName(user: { userRoles: { role: { name: RoleName } }[] } | null): RoleName | null {
  return user?.userRoles?.[0]?.role?.name ?? null;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const staffId = searchParams.get("staffId");

  if (!staffId) {
    return NextResponse.json({ error: "staffId is required" }, { status: 400 });
  }

  const user = await prisma.user.findUnique({
    where: { id: staffId },
    include: { profile: true, department: true, userRoles: { include: { role: true } } },
  });

  if (!user) {
    return NextResponse.json({ error: "Staff not found" }, { status: 404 });
  }

  const employeeType = normalizeEmployeeType(user.profile?.employeeType);
  // Employment status is sourced from the canonical User.status column.
  const employmentStatus = normalizeEmploymentStatus(user.status);
const userRoleName = getUserRoleName(user);
const isIntern =
  userRoleName === RoleName.INTERNSHIP ||
  employeeType === "intern" ||
  user.profile?.position === "Internship";
const staff = {
  id:           user.id,
  name:         user.profile?.name || user.name,
  appRole:      userRoleName === RoleName.ADMIN ? "boss" : userRoleName === RoleName.BOSS ? "boss" : userRoleName === RoleName.HR ? "hr" : userRoleName === RoleName.SUPER_ADMIN ? "super_admin" : isIntern ? "intern" : userRoleName === RoleName.NOT_YET_ROLE ? "not_yet_role" : "staff",
  role:         userRoleName === RoleName.ADMIN ? "Boss" : userRoleName === RoleName.BOSS ? "Boss" : userRoleName === RoleName.HR ? "Admin" : userRoleName === RoleName.SUPER_ADMIN ? "Super Admin" : isIntern ? "Internship" : userRoleName === RoleName.NOT_YET_ROLE ? "Not yet role" : user.profile?.position || "Staff",
  department:   user.department?.name || "General",
    cardId:       user.id.slice(-8).toUpperCase(),
    employeeType,
    workSchedule: normalizeWorkSchedule(user.profile?.workSchedule),
    employmentStatus,
    joinDate:     user.createdAt.toISOString().slice(0, 10),
    startDate:    user.profile?.startDate || undefined,
    endDate:      user.profile?.endDate || undefined,
    departmentId: user.departmentId,
    photoUrl:     user.profile?.photoUrl || undefined,
    email:        user.profile?.email || undefined,
    phone:        user.profile?.phone || user.phone || undefined,
    gender:       user.profile?.gender || undefined,
    dateOfBirth:  user.profile?.dateOfBirth || undefined,
    address:      user.profile?.address || undefined,
  };

  return NextResponse.json({ staff });
}

/**
 * PATCH /api/v1/staff-profile
 */
export async function PATCH(request: NextRequest) {
  const contentType = request.headers.get("content-type") || "";

  let staffId: string | null = null;
  let actorUserId: string | undefined;
  let email: string | undefined;
  let phone: string | undefined;
  let gender: string | undefined;
  let dateOfBirth: string | undefined;
  let address: string | undefined;
  let role: string | undefined;
  let employeeType: string | undefined;
  let workScheduleInput: string | undefined;
  let employmentStatus: string | undefined;
  let startDate: string | undefined;
  let endDate: string | undefined;
  let departmentId: string | undefined;
  // `null` = explicitly clear the photo (removePhoto), `undefined` = leave unchanged.
  let photoUrl: string | null | undefined;

  if (contentType.includes("multipart/form-data")) {
    const formData = await request.formData();
    // Absent field -> undefined (preserve stored value); present-but-empty
    // string stays "" so date fields can be deliberately cleared. Collapsing
    // both to undefined (the old `|| undefined`) made a status-only PATCH
    // wipe startDate/endDate — see profileUpdateData below.
    const getStr = (key: string): string | undefined => {
      const value = formData.get(key);
      return typeof value === "string" ? value : undefined;
    };
    staffId      = formData.get("staffId") as string | null;
    actorUserId  = getStr("actorUserId") || undefined;
    email        = getStr("email") || undefined;
    phone        = getStr("phone") || undefined;
    gender       = getStr("gender") || undefined;
    dateOfBirth  = getStr("dateOfBirth") || undefined;
    address      = getStr("address") || undefined;
    role         = getStr("role") || undefined;
    employeeType = getStr("employeeType") || undefined;
    workScheduleInput = getStr("workSchedule") || undefined;
    employmentStatus = getStr("employmentStatus") || undefined;
    startDate    = getStr("startDate");
    endDate      = getStr("endDate");
    // Keep present-but-empty as "" so choosing "No department" can clear the
    // assignment; only an absent field means "leave unchanged".
    departmentId = getStr("departmentId");
    const removePhoto = getStr("removePhoto") === "1" || getStr("removePhoto") === "true";

    const photoFile = formData.get("photo") as File | null;
    if (photoFile && photoFile.size > 0) {
        if (!isCloudinaryConfigured()) {
          console.warn("[staff-profile] Cloudinary is not configured; skipping photo upload.");
        } else {
        try {
          const buffer = Buffer.from(await photoFile.arrayBuffer());
          // Validate the actual image content (magic bytes + size), not the
          // browser-supplied filename/MIME type, before uploading.
          const check = checkImageUpload(buffer, photoFile.size);
          if (check.status === "error") {
            return NextResponse.json({ error: check.reason }, { status: 400 });
          }
          const base64 = buffer.toString("base64");
          const dataUri = `data:${check.mime};base64,${base64}`;
          
          const result = await cloudinary.uploader.upload(dataUri, {
            folder: "staff-profiles",
            public_id: `staff-${staffId}`,
            overwrite: true,
          });
          photoUrl = result.secure_url;
        } catch (err) {
          console.error("[staff-profile] Cloudinary upload error:", err);
          return NextResponse.json(
            { error: "Photo upload failed. Please try again." },
            { status: 500 }
          );
        }
        }
      }
    // No new photo uploaded but the user removed the existing one: clear it.
    if (photoUrl === undefined && removePhoto) {
      photoUrl = null;
    }
  } else {
    const body   = await request.json();
    staffId      = body.staffId;
    actorUserId  = body.actorUserId;
    email        = body.email;
    phone        = body.phone;
    gender       = body.gender;
    dateOfBirth  = body.dateOfBirth;
    address      = body.address;
    role         = body.role;
    employeeType = body.employeeType;
    workScheduleInput = body.workSchedule;
    employmentStatus = body.employmentStatus;
    startDate    = body.startDate;
    endDate      = body.endDate;
    departmentId = body.departmentId;
    photoUrl     = body.photoUrl;
    if (photoUrl === undefined && body.removePhoto) {
      photoUrl = null;
    }
  }

  if (!staffId) {
    return NextResponse.json({ error: "staffId is required" }, { status: 400 });
  }

  if (!actorUserId) {
    return NextResponse.json({ error: "actorUserId is required" }, { status: 400 });
  }

  const actor = await prisma.user.findUnique({
    where: { id: actorUserId },
    include: { userRoles: { include: { role: true } } },
  });

  const actorRoleName = getUserRoleName(actor);
  const canEditStaffProfile =
    actorUserId === staffId ||
    actorRoleName === RoleName.ADMIN ||
    actorRoleName === RoleName.BOSS ||
    actorRoleName === RoleName.HR ||
    actorRoleName === RoleName.SUPER_ADMIN;

  if (!canEditStaffProfile) {
    return NextResponse.json({ error: "Only HR, boss, or the profile owner can update this profile." }, { status: 403 });
  }

  try {
  const user = await prisma.user.findUnique({
    where: { id: staffId },
    include: { profile: true, department: true, userRoles: { include: { role: true } } },
  });

  if (!user) {
    return NextResponse.json({ error: "Staff not found" }, { status: 404 });
  }

  // Resolve department change (empty string clears the department).
  let nextDepartmentId: string | null | undefined;
  if (departmentId !== undefined) {
    const trimmedDepartmentId = typeof departmentId === "string" ? departmentId.trim() : "";
    nextDepartmentId = trimmedDepartmentId ? trimmedDepartmentId : null;
    if (nextDepartmentId) {
      const dept = await prisma.department.findUnique({ where: { id: nextDepartmentId }, select: { id: true } });
      if (!dept) {
        return NextResponse.json({ error: "Department not found" }, { status: 400 });
      }
    }
    await prisma.user.update({ where: { id: staffId }, data: { departmentId: nextDepartmentId } });
  }

  // HR, boss, admin and super_admin may change employment status. The profile
  // owner (a regular staff member) still cannot change their own status.
  const canChangeStatus =
    actorRoleName === RoleName.ADMIN ||
    actorRoleName === RoleName.BOSS ||
    actorRoleName === RoleName.HR ||
    actorRoleName === RoleName.SUPER_ADMIN;
  const nextEmploymentStatus = canChangeStatus
    ? normalizeEmploymentStatus(employmentStatus)
    : normalizeEmploymentStatus(user.status);
  await prisma.user.update({
    where: { id: staffId },
    data:  { status: nextEmploymentStatus },
  });

  // HR, admin, boss and super admin editing another user may only change start
  // date, end date, department, status, employee type and the intern schedule —
  // every other profile field is left untouched.
  const restrictToCore =
    (actorRoleName === RoleName.SUPER_ADMIN ||
      actorRoleName === RoleName.ADMIN ||
      actorRoleName === RoleName.BOSS ||
      actorRoleName === RoleName.HR) &&
    actorUserId !== staffId;
  // Only fields actually sent by the caller are written. A partial PATCH
  // (e.g. the staff list's employment-status dropdown, which sends only
  // staffId/actorUserId/employmentStatus) must not clear startDate/endDate
  // or reset employeeType to "regular" — the previous unconditional
  // `startDate: startDate || null` did exactly that on every status change.
  // A field sent as "" (edit form with the date cleared) still clears it.
  const currentEmployeeType = normalizeEmployeeType(user.profile?.employeeType);
  const nextEmployeeType =
    employeeType !== undefined ? normalizeEmployeeType(employeeType) : currentEmployeeType;
  const requestedSchedule =
    workScheduleInput !== undefined
      ? normalizeWorkSchedule(workScheduleInput)
      : normalizeWorkSchedule(user.profile?.workSchedule);
  // The half-day schedule only applies to interns; switching back to regular
  // or probation clears it to NORMAL so it cannot silently linger.
  const nextWorkSchedule =
    nextEmployeeType === "intern"
      ? requestedSchedule
      : WorkSchedule.NORMAL;
  const typeScheduleData = {
    ...(employeeType !== undefined && { employeeType: nextEmployeeType }),
    ...((employeeType !== undefined || workScheduleInput !== undefined) && {
      workSchedule: nextWorkSchedule,
    }),
  };
  const coreDateData = {
    ...(startDate !== undefined && { startDate: startDate || null }),
    ...(endDate !== undefined && { endDate: endDate || null }),
    ...typeScheduleData,
  };
  const fullProfileData = {
    ...(email !== undefined && { email }),
    ...(phone !== undefined && { phone }),
    ...(gender !== undefined && { gender }),
    ...(dateOfBirth !== undefined && { dateOfBirth }),
    ...(address !== undefined && { address }),
    ...(role !== undefined && { position: role }),
    ...(photoUrl !== undefined && { photoUrl }),
    ...coreDateData,
  };
  const profileUpdateData = restrictToCore ? coreDateData : fullProfileData;

  // Upsert profile in Neon
  const updatedProfile = await prisma.profile.upsert({
    where: { userId: staffId },
    update: profileUpdateData,
    create: {
      userId: staffId,
      name:   user.name,
      ...(restrictToCore ? coreDateData : fullProfileData),
    },
  });

  const effectiveDepartmentId = nextDepartmentId !== undefined ? nextDepartmentId : user.departmentId;
  let departmentName = user.department?.name || "General";
  if (nextDepartmentId !== undefined) {
    if (nextDepartmentId) {
      const dept = await prisma.department.findUnique({ where: { id: nextDepartmentId }, select: { name: true } });
      departmentName = dept?.name || "General";
    } else {
      departmentName = "General";
    }
  }

  const savedEmployeeType = normalizeEmployeeType(updatedProfile.employeeType);
  const savedEmploymentStatus = nextEmploymentStatus;
  const userRoleName = getUserRoleName(user);
  const isIntern =
    userRoleName === RoleName.INTERNSHIP ||
    savedEmployeeType === "intern" ||
    updatedProfile.position === "Internship";

  const updatedStaff = {
    id:           user.id,
    name:         updatedProfile.name || user.name,
    appRole:      userRoleName === RoleName.ADMIN ? "boss" : userRoleName === RoleName.BOSS ? "boss" : userRoleName === RoleName.HR ? "hr" : userRoleName === RoleName.SUPER_ADMIN ? "super_admin" : isIntern ? "intern" : userRoleName === RoleName.NOT_YET_ROLE ? "not_yet_role" : "staff",
    role:         userRoleName === RoleName.ADMIN ? "Boss" : userRoleName === RoleName.BOSS ? "Boss" : userRoleName === RoleName.HR ? "Admin" : userRoleName === RoleName.SUPER_ADMIN ? "Super Admin" : isIntern ? "Internship" : userRoleName === RoleName.NOT_YET_ROLE ? "Not yet role" : updatedProfile.position || "Staff",
    department:   departmentName,
    departmentId: effectiveDepartmentId,
    cardId:       user.id.slice(-8).toUpperCase(),
    employeeType: savedEmployeeType,
    workSchedule: normalizeWorkSchedule(updatedProfile.workSchedule),
    employmentStatus: savedEmploymentStatus,
    joinDate:     user.createdAt.toISOString().slice(0, 10),
    startDate:    updatedProfile.startDate || undefined,
    endDate:      updatedProfile.endDate || undefined,
    photoUrl:     updatedProfile.photoUrl || undefined,
    email:        updatedProfile.email || undefined,
    phone:        updatedProfile.phone || user.phone || undefined,
    gender:       updatedProfile.gender || undefined,
    dateOfBirth:  updatedProfile.dateOfBirth || undefined,
    address:      updatedProfile.address || undefined,
  };

  return NextResponse.json({ staff: updatedStaff });
  } catch (error) {
    console.error("[staff-profile] PATCH error:", error);
    const message = error instanceof Error ? error.message : "Failed to save profile.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * DELETE /api/v1/staff-profile?staffId=xxx
 */
export async function DELETE(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const staffId = searchParams.get("staffId");
  const field   = searchParams.get("field");
  const actorUserId = searchParams.get("actorUserId") || undefined;

  if (!staffId) {
    return NextResponse.json({ error: "staffId is required" }, { status: 400 });
  }

  if (!actorUserId) {
    return NextResponse.json({ error: "actorUserId is required" }, { status: 400 });
  }

  const actor = await prisma.user.findUnique({
    where: { id: actorUserId },
    include: { userRoles: { include: { role: true } } },
  });

  const actorRoleName = getUserRoleName(actor);
  const canDeleteStaffProfile =
    actorUserId === staffId ||
    actorRoleName === RoleName.ADMIN ||
    actorRoleName === RoleName.BOSS ||
    actorRoleName === RoleName.HR ||
    actorRoleName === RoleName.SUPER_ADMIN;

  if (!canDeleteStaffProfile) {
    return NextResponse.json({ error: "Only HR, admin, or the profile owner can delete this profile." }, { status: 403 });
  }

  const user = await prisma.user.findUnique({
    where: { id: staffId },
    include: { profile: true },
  });

  if (!user) {
    return NextResponse.json({ error: "Staff not found" }, { status: 404 });
  }

  // Clear a specific field only
  if (field) {
    if (field === "photoUrl") {
      await prisma.profile.update({
        where: { userId: staffId },
        data:  { photoUrl: null },
      });
    }
    return NextResponse.json({ success: true });
  }

  // Full deletion
  try {
    await prisma.attendance.deleteMany({ where: { userId: staffId } });
    await prisma.leaveRequest.deleteMany({ where: { userId: staffId } });
    await prisma.profile.deleteMany({ where: { userId: staffId } });
    await prisma.user.delete({ where: { id: staffId } });
  } catch (error) {
    console.error("[staff-profile] Deletion error:", error);
    return NextResponse.json({ error: "Failed to delete staff" }, { status: 500 });
  }

  return NextResponse.json({ success: true, deleted: user.name });
}
