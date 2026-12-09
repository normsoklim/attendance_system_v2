// src/app/api/v1/admin/office-locations/route.ts
// Super Admin office location (geofence) management.
//
// GET    /api/v1/admin/office-locations  -> list all office locations
// POST   /api/v1/admin/office-locations  -> create a new office location
// PATCH  /api/v1/admin/office-locations  -> update an existing office location
// DELETE /api/v1/admin/office-locations  -> deactivate an office location

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { RoleName } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { getAuthenticatedUser } from "@/server/modules/auth/sessionUser";

export const dynamic = "force-dynamic";

function isSuperAdmin(role: RoleName | null): boolean {
  return role === RoleName.SUPER_ADMIN;
}

function parseNumber(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export async function GET() {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (!isSuperAdmin(user.role)) {
      return NextResponse.json({ error: "Only Super Admin can manage office locations." }, { status: 403 });
    }

    const locations = await prisma.officeLocation.findMany({
      orderBy: { createdAt: "asc" },
    });

    return NextResponse.json({ locations });
  } catch (error) {
    console.error("[admin/office-locations] GET failed:", error);
    return NextResponse.json({ error: "Could not load office locations." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (!isSuperAdmin(user.role)) {
      return NextResponse.json({ error: "Only Super Admin can manage office locations." }, { status: 403 });
    }

    const body = (await request.json()) as {
      name?: unknown;
      latitude?: unknown;
      longitude?: unknown;
      allowedRadiusMeters?: unknown;
      maxAccuracyMeters?: unknown;
      isActive?: unknown;
    };

    const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
    const latitude = parseNumber(body.latitude);
    const longitude = parseNumber(body.longitude);
    const allowedRadiusMeters = parseNumber(body.allowedRadiusMeters) ?? 100;
    const maxAccuracyMeters = parseNumber(body.maxAccuracyMeters) ?? 50;

    if (!name) {
      return NextResponse.json({ error: "Office name is required." }, { status: 400 });
    }
    if (latitude === null || latitude < -90 || latitude > 90) {
      return NextResponse.json({ error: "Latitude must be between -90 and 90." }, { status: 400 });
    }
    if (longitude === null || longitude < -180 || longitude > 180) {
      return NextResponse.json({ error: "Longitude must be between -180 and 180." }, { status: 400 });
    }
    if (allowedRadiusMeters <= 0 || allowedRadiusMeters > 50000) {
      return NextResponse.json({ error: "Allowed radius must be between 1 and 50000 meters." }, { status: 400 });
    }
    if (maxAccuracyMeters <= 0 || maxAccuracyMeters > 10000) {
      return NextResponse.json({ error: "Maximum GPS accuracy must be between 1 and 10000 meters." }, { status: 400 });
    }

    const location = await prisma.officeLocation.create({
      data: {
        id: randomUUID(),
        name,
        latitude,
        longitude,
        allowedRadiusMeters: Math.round(allowedRadiusMeters),
        maxAccuracyMeters: Math.round(maxAccuracyMeters),
        isActive: body.isActive === false ? false : true,
      },
    });

    return NextResponse.json({ location }, { status: 201 });
  } catch (error) {
    console.error("[admin/office-locations] POST failed:", error);
    return NextResponse.json({ error: "Could not create the office location." }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (!isSuperAdmin(user.role)) {
      return NextResponse.json({ error: "Only Super Admin can manage office locations." }, { status: 403 });
    }

    const body = (await request.json()) as {
      id?: unknown;
      name?: unknown;
      latitude?: unknown;
      longitude?: unknown;
      allowedRadiusMeters?: unknown;
      maxAccuracyMeters?: unknown;
      isActive?: unknown;
    };

    const id = typeof body.id === "string" ? body.id : "";
    if (!id) {
      return NextResponse.json({ error: "Office location id is required." }, { status: 400 });
    }

    const data: Record<string, unknown> = {};

    if (body.name !== undefined) {
      const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
      if (!name) {
        return NextResponse.json({ error: "Office name cannot be empty." }, { status: 400 });
      }
      data.name = name;
    }
    if (body.latitude !== undefined) {
      const latitude = parseNumber(body.latitude);
      if (latitude === null || latitude < -90 || latitude > 90) {
        return NextResponse.json({ error: "Latitude must be between -90 and 90." }, { status: 400 });
      }
      data.latitude = latitude;
    }
    if (body.longitude !== undefined) {
      const longitude = parseNumber(body.longitude);
      if (longitude === null || longitude < -180 || longitude > 180) {
        return NextResponse.json({ error: "Longitude must be between -180 and 180." }, { status: 400 });
      }
      data.longitude = longitude;
    }
    if (body.allowedRadiusMeters !== undefined) {
      const radius = parseNumber(body.allowedRadiusMeters);
      if (radius === null || radius <= 0 || radius > 50000) {
        return NextResponse.json({ error: "Allowed radius must be between 1 and 50000 meters." }, { status: 400 });
      }
      data.allowedRadiusMeters = Math.round(radius);
    }
    if (body.maxAccuracyMeters !== undefined) {
      const accuracy = parseNumber(body.maxAccuracyMeters);
      if (accuracy === null || accuracy <= 0 || accuracy > 10000) {
        return NextResponse.json({ error: "Maximum GPS accuracy must be between 1 and 10000 meters." }, { status: 400 });
      }
      data.maxAccuracyMeters = Math.round(accuracy);
    }
    if (typeof body.isActive === "boolean") {
      data.isActive = body.isActive;
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: "No fields to update." }, { status: 400 });
    }

    const location = await prisma.officeLocation.update({
      where: { id },
      data,
    });

    return NextResponse.json({ location });
  } catch (error) {
    console.error("[admin/office-locations] PATCH failed:", error);
    return NextResponse.json({ error: "Could not update the office location." }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (!isSuperAdmin(user.role)) {
      return NextResponse.json({ error: "Only Super Admin can manage office locations." }, { status: 403 });
    }

    const id = new URL(request.url).searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Office location id is required." }, { status: 400 });
    }

    // Soft delete: deactivate instead of removing history.
    const location = await prisma.officeLocation.update({
      where: { id },
      data: { isActive: false },
    });

    return NextResponse.json({ location });
  } catch (error) {
    console.error("[admin/office-locations] DELETE failed:", error);
    return NextResponse.json({ error: "Could not deactivate the office location." }, { status: 500 });
  }
}