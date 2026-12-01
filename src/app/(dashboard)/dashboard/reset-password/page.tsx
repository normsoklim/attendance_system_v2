"use client";

import { useSession } from "@/app/lib/session-context";
import ResetPasswordPage from "@/features/auth/components/resetPasswordPage";

export default function ResetPasswordRoutePage() {
  const { currentUser, snapshot } = useSession();

  if (!currentUser || !snapshot) return null;

  return (
    <ResetPasswordPage
      snapshot={snapshot}
      currentUser={currentUser}
    />
  );
}
