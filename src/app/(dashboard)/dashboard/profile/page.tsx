"use client";

import { useSession } from "@/app/lib/session-context";
import ProfilePage from "@/features/profile/components/profilePage";

export default function ProfileRoutePage() {
  const { currentUser, updateSessionUser } = useSession();

  if (!currentUser) return null;

  return (
    <ProfilePage
      currentUser={currentUser}
      onProfileSaved={updateSessionUser}
    />
  );
}
