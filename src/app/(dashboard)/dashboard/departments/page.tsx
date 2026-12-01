"use client";

import { useSession } from "@/app/lib/session-context";
import DepartmentsPage from "@/features/departments/components/departmentsPage";

export default function DepartmentsRoutePage() {
  const { currentUser } = useSession();

  if (!currentUser) return null;

  return <DepartmentsPage role={currentUser.role} />;
}