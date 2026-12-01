"use client";

import { useSession } from "@/app/lib/session-context";
import ActivityPage from "@/features/activities/components/activityPage";

import "../../dashboard.css";

export default function ActivitiesRoutePage() {
  const { snapshot } = useSession();

  if (!snapshot) return null;

  return <ActivityPage snapshot={snapshot} />;
}
