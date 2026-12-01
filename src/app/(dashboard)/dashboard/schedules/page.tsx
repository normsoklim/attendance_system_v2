"use client";

import { useSession } from "@/app/lib/session-context";
import SchedulePage from "@/features/schedules/components/schedulePage";

export default function SchedulesRoutePage() {
  const { snapshot, currentUser } = useSession();

  if (!snapshot) return null;

  return <SchedulePage snapshot={snapshot} currentUser={currentUser} />;
}
