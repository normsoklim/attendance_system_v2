// src/app/api/v1/departments/route.ts

import { NextResponse } from "next/server";
import { prisma } from "@/server/database/prisma";

export const dynamic = "force-dynamic";

/**
 * GET /api/v1/departments
 * Returns the list of departments for selection in profile forms.
 */
export async function GET() {
  try {
    const departments = await prisma.department.findMany({
      select: { id: true, name: true },
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
    });

    return NextResponse.json({ departments });
  } catch (error) {
    console.error("[departments] Failed to load departments:", error);
    return NextResponse.json({ error: "Failed to load departments" }, { status: 500 });
  }
}