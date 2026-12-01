"use client";

import { useSession } from "@/app/lib/session-context";
import ReportPage from "@/features/reports/components/reportPage";

export default function ReportsRoutePage() {
  const { snapshot } = useSession();

  if (!snapshot) return null;

  return <ReportPage snapshot={snapshot} />;
}
