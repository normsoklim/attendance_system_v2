// src/app/api/v1/departments/route.ts
//
// Department CRUD.
//   GET    /api/v1/departments            -> list departments (any authenticated user; used by filters/forms)
//   POST   /api/v1/departments            -> create a department (Super Admin / Admin only)
//   PATCH  /api/v1/departments            -> update a department (Super Admin / Admin only)
//   DELETE /api/v1/departments?id=<id>    -> delete a department (Super Admin / Admin only)
//
// "Admin" in the UI maps to the HR role (RoleName.HR); "Super Admin" maps to
// RoleName.SUPER_ADMIN. Both are allowed to manage departments.

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { RoleName } from "@prisma/client";
import { prisma } from "@/server/database/prisma";
import { getAuthenticatedUser } from "@/server/modules/auth/sessionUser";
import { cached, invalidateTag } from "@/server/lib/cache";

export const dynamic = "force-dynamic";

/**
 * Departments change rarely and are read on nearly every dashboard page (filter
 * dropdowns, profile forms). Cache the list for a short window and bust it on
 * every mutation so reads avoid a repeated Prisma round-trip.
 */
const DEPARTMENTS_CACHE_KEY = "departments:list";
const DEPARTMENTS_CACHE_TAGS = ["departments"];
const DEPARTMENTS_CACHE_TTL_MS = 60_000;

type DepartmentListItem = {
  id: string;
  name: string;
  description: string | null;
  sortOrder: number;
  memberCount: number;
};

async function loadDepartments(): Promise<DepartmentListItem[]> {
  const departments = await prisma.department.findMany({
    select: {
      id: true,
      name: true,
      description: true,
      sortOrder: true,
      _count: { select: { users: true } },
    },
    orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
  });

  return departments.map((dept) => ({
    id: dept.id,
    name: dept.name,
    description: dept.description,
    sortOrder: dept.sortOrder,
    memberCount: dept._count.users,
  }));
}

function canManageDepartments(role: RoleName | null): boolean {
  return role === RoleName.SUPER_ADMIN || role === RoleName.HR;
}

function normalizeSortOrder(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.trunc(parsed) : null;
}

/**
 * GET /api/v1/departments
 * Returns the list of departments. Public to any authenticated dashboard user so
 * profile forms and attendance filters can populate the department selector.
 */
export async function GET() {
  try {
    const departments = await cached(
      DEPARTMENTS_CACHE_KEY,
      { ttl: DEPARTMENTS_CACHE_TTL_MS, tags: DEPARTMENTS_CACHE_TAGS },
      loadDepartments,
    );

    return NextResponse.json({ departments });
  } catch (error) {
    console.error("[departments] Failed to load departments:", error);
    return NextResponse.json({ error: "Failed to load departments" }, { status: 500 });
  }
}

/**
 * POST /api/v1/departments
 * Create a new department. Restricted to Super Admin / Admin.
 */
export async function POST(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (!canManageDepartments(user.role)) {
      return NextResponse.json(
        { error: "Only Super Admin and Admin can manage departments." },
        { status: 403 },
      );
    }

    const body = (await request.json()) as {
      name?: unknown;
      description?: unknown;
      sortOrder?: unknown;
    };

    const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
    const description =
      typeof body.description === "string" ? body.description.trim().slice(0, 500) || null : null;
    const sortOrder = normalizeSortOrder(body.sortOrder) ?? 0;

    if (!name) {
      return NextResponse.json({ error: "Department name is required." }, { status: 400 });
    }

    const existing = await prisma.department.findUnique({ where: { name } });
    if (existing) {
      return NextResponse.json(
        { error: "A department with this name already exists." },
        { status: 409 },
      );
    }

    const department = await prisma.department.create({
      data: {
        id: randomUUID(),
        name,
        description,
        sortOrder,
      },
    });

    // The cached list is now stale.
    invalidateTag(DEPARTMENTS_CACHE_TAGS[0]);

    return NextResponse.json({ department }, { status: 201 });
  } catch (error) {
    console.error("[departments] POST failed:", error);
    return NextResponse.json({ error: "Could not create the department." }, { status: 500 });
  }
}

/**
 * PATCH /api/v1/departments
 * Update an existing department. Restricted to Super Admin / Admin.
 */
export async function PATCH(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (!canManageDepartments(user.role)) {
      return NextResponse.json(
        { error: "Only Super Admin and Admin can manage departments." },
        { status: 403 },
      );
    }

    const body = (await request.json()) as {
      id?: unknown;
      name?: unknown;
      description?: unknown;
      sortOrder?: unknown;
    };

    const id = typeof body.id === "string" ? body.id : "";
    if (!id) {
      return NextResponse.json({ error: "Department id is required." }, { status: 400 });
    }

    const data: Record<string, unknown> = {};

    if (body.name !== undefined) {
      const name = typeof body.name === "string" ? body.name.trim().slice(0, 120) : "";
      if (!name) {
        return NextResponse.json({ error: "Department name cannot be empty." }, { status: 400 });
      }
      data.name = name;
    }
    if (body.description !== undefined) {
      data.description =
        typeof body.description === "string"
          ? body.description.trim().slice(0, 500) || null
          : null;
    }
    if (body.sortOrder !== undefined) {
      data.sortOrder = normalizeSortOrder(body.sortOrder) ?? 0;
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ error: "No fields to update." }, { status: 400 });
    }

    // Guard against renaming to an existing name.
    if (typeof data.name === "string") {
      const duplicate = await prisma.department.findFirst({
        where: { name: data.name, id: { not: id } },
      });
      if (duplicate) {
        return NextResponse.json(
          { error: "A department with this name already exists." },
          { status: 409 },
        );
      }
    }

    const department = await prisma.department.update({
      where: { id },
      data,
    });

    // The cached list is now stale.
    invalidateTag(DEPARTMENTS_CACHE_TAGS[0]);

    return NextResponse.json({ department });
  } catch (error) {
    console.error("[departments] PATCH failed:", error);
    return NextResponse.json({ error: "Could not update the department." }, { status: 500 });
  }
}

/**
 * DELETE /api/v1/departments?id=<id>
 * Delete a department. Restricted to Super Admin / Admin. A department that is
 * still assigned to users cannot be deleted.
 */
export async function DELETE(request: Request) {
  try {
    const user = await getAuthenticatedUser();
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (!canManageDepartments(user.role)) {
      return NextResponse.json(
        { error: "Only Super Admin and Admin can manage departments." },
        { status: 403 },
      );
    }

    const id = new URL(request.url).searchParams.get("id");
    if (!id) {
      return NextResponse.json({ error: "Department id is required." }, { status: 400 });
    }

    const assigned = await prisma.user.count({ where: { departmentId: id } });
    if (assigned > 0) {
      return NextResponse.json(
        { error: "This department is assigned to staff and cannot be deleted." },
        { status: 409 },
      );
    }

    await prisma.department.delete({ where: { id } });

    // The cached list is now stale.
    invalidateTag(DEPARTMENTS_CACHE_TAGS[0]);

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error("[departments] DELETE failed:", error);
    return NextResponse.json({ error: "Could not delete the department." }, { status: 500 });
  }
}