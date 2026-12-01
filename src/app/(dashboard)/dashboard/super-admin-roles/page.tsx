"use client";

import { useSession } from "@/app/lib/session-context";
import SuperAdminRolesPage from "@/features/roles/components/superAdminRolesPage";

export default function SuperAdminRolesPageRoute() {
  const { currentUser, refresh } = useSession();

  if (!currentUser) return null;

  return (
    <SuperAdminRolesPage
      currentUser={{ id: currentUser.id, role: currentUser.role }}
      onRefresh={refresh}
    />
  );
}
