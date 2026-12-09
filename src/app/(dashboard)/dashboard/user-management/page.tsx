"use client";

import { useSession } from "@/app/lib/session-context";
import UserManagementPage from "@/features/roles/components/userManagementPage";

export default function UserManagementPageRoute() {
  const { currentUser, refresh } = useSession();

  if (!currentUser) return null;

  return (
    <UserManagementPage
      currentUser={{ id: currentUser.id, role: currentUser.role }}
      onRefresh={refresh}
    />
  );
}
