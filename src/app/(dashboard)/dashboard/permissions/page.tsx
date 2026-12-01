"use client";

import { useSession } from "@/app/lib/session-context";
import PermissionPage from "@/features/permissions/components/permissionPage";

export default function PermissionsRoutePage() {
  const { currentUser, snapshot, refresh } = useSession();

  if (!snapshot || !currentUser) return null;

  return (
    <PermissionPage
      snapshot={snapshot}
      onRefresh={refresh}
      currentUser={currentUser}
      mode="review"
    />
  );
}
