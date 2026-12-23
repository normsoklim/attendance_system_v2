// src/app/api/v1/profiles/route.ts

import { NextRequest, NextResponse } from "next/server";
import { RoleName } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { v2 as cloudinary } from "cloudinary";
import type { EmployeeType, EmploymentStatus, UserProfile, UserRole } from "@/shared/types";
import { prismaRoleToClient, getRoleLabel } from "@/server/security/rbac";
import { checkImageUpload } from "@/shared/security/file-signature";

export const dynamic = "force-dynamic";

cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

function getUserRoleName(user: { userRoles: { role: { name: RoleName } }[] } | null): RoleName | null {
  return user?.userRoles?.[0]?.role?.name ?? null;
}

function normalizeEmployeeType(value?: string | null): EmployeeType {
  return value === "intern" || value === "probation" || value === "regular" ? value : "regular";
}

const EMPLOYMENT_STATUSES = ["active", "on_leave", "suspended", "resigned", "terminated", "retired"] as const;
function normalizeEmploymentStatus(value?: string | null): EmploymentStatus {
  return EMPLOYMENT_STATUSES.includes(value as (typeof EMPLOYMENT_STATUSES)[number])
    ? (value as EmploymentStatus)
    : "active";
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const userId = searchParams.get("userId");

    if (!userId) {
      return NextResponse.json({ message: "userId is required." }, { status: 400 });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { profile: true, userRoles: { include: { role: true } } },
    });

    if (!user) {
      return NextResponse.json({ message: "User not found." }, { status: 404 });
    }

    const userRoleName = getUserRoleName(user);
    const baseRole = userRoleName ? prismaRoleToClient(userRoleName) : "not_yet_role";
    const isIntern =
      userRoleName === RoleName.INTERNSHIP ||
      user.profile?.employeeType === "intern" ||
      user.profile?.position === "Internship";
    const resolvedRole: UserRole =
      isIntern && (baseRole === "staff" || baseRole === "not_yet_role") ? "intern" : baseRole;
    const profile: UserProfile = {
      userId,
      name:        user.profile?.name || user.name,
      role:        resolvedRole,
      phone:       user.profile?.phone || user.phone || undefined,
      email:       user.profile?.email || undefined,
      gender:      user.profile?.gender || undefined,
      dateOfBirth: user.profile?.dateOfBirth || undefined,
      address:     user.profile?.address || undefined,
      position:    user.profile?.position || getRoleLabel(resolvedRole),
      employeeType: normalizeEmployeeType(user.profile?.employeeType),
      workSchedule: user.profile?.workSchedule || "NORMAL",
      // Employment status is sourced from the canonical User.status column.
      employmentStatus: normalizeEmploymentStatus(user.status),
      bio:         user.profile?.bio || undefined,
      photoUrl:    user.profile?.photoUrl || undefined,
    };

    return NextResponse.json({ profile });
  } catch (error) {
    console.error("[user-profile] GET failed:", error);
    return NextResponse.json({ message: "User not found." }, { status: 404 });
  }
}

export async function PATCH(request: NextRequest) {
  const contentType = request.headers.get("content-type") || "";
  const formData = contentType.includes("multipart/form-data")
    ? await request.formData()
    : null;
  const body = formData ? null : await request.json();

  const userId = formData
    ? String(formData.get("userId") || "")
    : String(body.userId || "");

  if (!userId) {
    return NextResponse.json({ message: "userId is required." }, { status: 400 });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { profile: true, userRoles: { include: { role: true } } },
  });

  if (!user) {
    return NextResponse.json({ message: "User not found." }, { status: 404 });
  }

  let photoUrl = user.profile?.photoUrl || undefined;

  if (formData) {
    const photoFile = formData.get("photo") as File | null;
    if (photoFile && photoFile.size > 0) {
      try {
        const buffer  = Buffer.from(await photoFile.arrayBuffer());
        // Validate the actual image content (magic bytes + size) before upload.
        const check = checkImageUpload(buffer, photoFile.size);
        if (check.status === "error") {
          return NextResponse.json({ message: check.reason }, { status: 400 });
        }
        const base64  = buffer.toString("base64");
        const dataUri = `data:${check.mime};base64,${base64}`;
        const result  = await cloudinary.uploader.upload(dataUri, {
          folder:    "user-profiles",
          public_id: `user-${userId}`,
          overwrite: true,
        });
        photoUrl = result.secure_url;
      } catch (err) {
        console.error("[user-profile] Cloudinary upload error:", err);
        return NextResponse.json(
          { message: "Photo upload failed. Please try again." },
          { status: 500 }
        );
      }
    }
  } else if (body?.photoUrl !== undefined) {
    photoUrl = body.photoUrl;
  }

  const getValue = (key: string) =>
    (formData ? String(formData.get(key) || "") : body?.[key])?.trim() || undefined;
  const requestedEmployeeType = getValue("employeeType");
  const employeeType = requestedEmployeeType
    ? normalizeEmployeeType(requestedEmployeeType)
    : normalizeEmployeeType(user.profile?.employeeType);
  const userRoleName = getUserRoleName(user);
  // HR, boss, admin and super_admin may change employment status. Everyone
  // else keeps the current User.status value.
  const canChangeStatus =
    userRoleName === RoleName.ADMIN ||
    userRoleName === RoleName.BOSS ||
    userRoleName === RoleName.HR ||
    userRoleName === RoleName.SUPER_ADMIN;
  const employmentStatus = canChangeStatus
    ? getValue("employmentStatus")
      ? normalizeEmploymentStatus(getValue("employmentStatus"))
      : normalizeEmploymentStatus(user.status)
    : normalizeEmploymentStatus(user.status);

  // Persist employment status to the canonical User.status column.
  await prisma.user.update({
    where: { id: userId },
    data:  { status: employmentStatus },
  });

  const nextWorkSchedule =
    employeeType === "intern" ? user.profile?.workSchedule || "NORMAL" : "NORMAL";
  const updatedProfile = await prisma.profile.upsert({
    where: { userId },
    update: {
      name:        getValue("name") || user.name,
      email:       getValue("email"),
      phone:       getValue("phone") || user.phone || undefined,
      gender:      getValue("gender"),
      dateOfBirth: getValue("dateOfBirth"),
      address:     getValue("address"),
      position:    getValue("position"),
      employeeType,
      workSchedule: nextWorkSchedule,
      bio:         getValue("bio"),
      photoUrl,
    },
    create: {
      userId,
      name:        getValue("name") || user.name,
      email:       getValue("email"),
      phone:       getValue("phone") || user.phone || undefined,
      gender:      getValue("gender"),
      dateOfBirth: getValue("dateOfBirth"),
      address:     getValue("address"),
      position:    getValue("position"),
      employeeType,
      workSchedule: nextWorkSchedule,
      bio:         getValue("bio"),
      photoUrl,
    },
  });

  const baseRole = userRoleName ? prismaRoleToClient(userRoleName) : "not_yet_role";
  const isIntern =
    userRoleName === RoleName.INTERNSHIP ||
    updatedProfile.employeeType === "intern" ||
    updatedProfile.position === "Internship";
  const resolvedRole: UserRole =
    isIntern && (baseRole === "staff" || baseRole === "not_yet_role") ? "intern" : baseRole;

  const profile: UserProfile = {
    userId,
    name:        updatedProfile.name || user.name,
    role:        resolvedRole,
    phone:       updatedProfile.phone || undefined,
    email:       updatedProfile.email || undefined,
    gender:      updatedProfile.gender || undefined,
    dateOfBirth: updatedProfile.dateOfBirth || undefined,
    address:     updatedProfile.address || undefined,
    position:    updatedProfile.position || undefined,
    employeeType: normalizeEmployeeType(updatedProfile.employeeType),
    workSchedule: updatedProfile.workSchedule || "NORMAL",
    employmentStatus,
    bio:         updatedProfile.bio || undefined,
    photoUrl:    updatedProfile.photoUrl || undefined,
  };

  return NextResponse.json({
    profile,
    user: {
      id:       user.id,
      username: user.name,
      name:     profile.name,
      phone:    profile.phone,
      role:     profile.role,
      staffId:  user.id,
      photoUrl: profile.photoUrl,
    },
  });
}
