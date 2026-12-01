"use client";

import { Suspense } from "react";
import StaffPage from "@/features/staff/components/staffPage";

export default function StaffRoutePage() {
  // `useSearchParams` (used inside StaffPage) requires a Suspense boundary
  // when the route is statically prerendered, otherwise the production build
  // fails with "useSearchParams() should be wrapped in a suspense boundary".
  // The dashboard layout already renders its own loading state, so the
  // fallback here is intentionally empty.
  return (
    <Suspense fallback={null}>
      <StaffPage />
    </Suspense>
  );
}
