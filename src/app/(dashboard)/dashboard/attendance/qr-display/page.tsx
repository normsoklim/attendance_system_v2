// src/app/(dashboard)/dashboard/attendance/qr-display/page.tsx
// QR Code display page for the attendance scanning station.
// Shows two QR codes: one for check-in and one for check-out.
// The QR codes auto-refresh before the tokens expire.

import { cookies } from "next/headers";
import { AlertCircle } from "lucide-react";
import { prisma } from "@/server/database/prisma";
import { SESSION_COOKIE_KEY } from "@/app/lib/session";
import { getOrCreatePermanentCheckInCheckOutTokens } from "@/server/modules/attendance/attendance-token.service";
import { QrCodeDisplay } from "@/features/attendance/components/qr-code-display";

export const dynamic = "force-dynamic";

async function getAuthenticatedUserId(): Promise<string | null> {
  try {
    const cookieStore = await cookies();
    const sessionCookie = cookieStore.get(SESSION_COOKIE_KEY);
    if (!sessionCookie) return null;

    const stored = JSON.parse(decodeURIComponent(sessionCookie.value));
    const user = stored?.user;
    if (!user || !user.id) return null;

    return user.id;
  } catch {
    return null;
  }
}

export default async function QrDisplayPage() {
  const userId = await getAuthenticatedUserId();

  if (!userId) {
    return (
      <div className="qrd-page">
        <div className="qrd-empty-state">
          <span className="qrd-empty-icon">
            <AlertCircle size={26} />
          </span>
          <h1>Authentication Required</h1>
          <p>Please log in to view the QR display.</p>
        </div>
      </div>
    );
  }

  // Get the active company schedule
  const schedule = await prisma.companySchedule.findFirst({
    where: { isActive: true },
  });

  if (!schedule) {
    return (
      <div className="qrd-page">
        <div className="qrd-empty-state">
          <span className="qrd-empty-icon">
            <AlertCircle size={26} />
          </span>
          <h1>Configuration Error</h1>
          <p>No active company schedule configured.</p>
        </div>
      </div>
    );
  }

  // Return the two permanent QR tokens (check-in and check-out). These never
  // change and never expire, so the displayed QR codes stay the same forever.
  const { checkIn, checkOut } =
    await getOrCreatePermanentCheckInCheckOutTokens();

  // Fetch all staff users so the QR display station can show everyone who is
  // registered to check in / out. Mirrors the staff filter used on the
  // attendance dashboard (STAFF, HR, INTERNSHIP, NOT_YET_ROLE).
  const allUsers = await prisma.user.findMany({
    select: {
      id: true,
      name: true,
      phone: true,
      department: { select: { name: true } },
      profile: {
        select: {
          name: true,
          email: true,
          phone: true,
          position: true,
          photoUrl: true,
          employeeType: true,
        },
      },
      userRoles: { include: { role: true } },
    },
    orderBy: { name: "asc" },
  });

  const STAFF_ROLES = ["STAFF", "HR", "INTERNSHIP", "NOT_YET_ROLE"] as const;

  const users = allUsers
    .filter((user) => {
      const roleName = user.userRoles?.[0]?.role?.name;
      return STAFF_ROLES.includes(roleName as any);
    })
    .map((user) => ({
      id: user.id,
      name: user.profile?.name || user.name,
      role: user.profile?.position || (user.userRoles?.[0]?.role?.name?.toLowerCase() || "staff"),
      department: user.department?.name || "General",
      photoUrl: user.profile?.photoUrl || undefined,
      email: user.profile?.email || undefined,
      phone: user.profile?.phone || user.phone || undefined,
    }));

  const initialData = {
    checkIn: {
      token: checkIn.token,
      category: checkIn.category,
      eventType: checkIn.eventType,
      expiresAt: checkIn.expiresAt.toISOString(),
      expiresInSeconds: checkIn.expiresInSeconds,
    },
    checkOut: {
      token: checkOut.token,
      category: checkOut.category,
      eventType: checkOut.eventType,
      expiresAt: checkOut.expiresAt.toISOString(),
      expiresInSeconds: checkOut.expiresInSeconds,
    },
  };

  // Resolve the public origin to embed inside the QR codes. We prefer the
  // configured production URL (NEXTAUTH_URL / NEXT_PUBLIC_APP_URL) so a QR
  // downloaded on a localhost dev machine still scans against production.
  const preferredOrigin =
    process.env.NEXTAUTH_URL?.trim() ||
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    undefined;

  return (
    <QrCodeDisplay
      initialData={initialData}
      preferredOrigin={preferredOrigin}
      users={users}
    />
  );
}
