"use client";

import { useSession } from "@/app/lib/session-context";
import ReportBackupPage from "@/features/report-backup/components/reportBackupPage";

export default function ReportBackupRoutePage() {
  const { currentUser } = useSession();

  if (!currentUser) return null;

  return <ReportBackupPage currentUser={currentUser} />;
}
