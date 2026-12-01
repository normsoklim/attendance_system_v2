"use client";

import { useSession } from "@/app/lib/session-context";
import AdminRolesPage from "@/features/roles/components/adminRolesPage";

export default function RolesRoutePage() {
  const { currentUser, snapshot, refresh } = useSession();

  if (!snapshot || !currentUser) return null;

  return (
    <AdminRolesPage
      snapshot={snapshot}
      currentUser={currentUser}
      onRefresh={refresh}
    />
  );
}
