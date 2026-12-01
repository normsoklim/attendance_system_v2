"use client";

import { useQuery } from "@tanstack/react-query";
import { getStaffClient } from "../api/staff.client";
import { staffKeys } from "../staff.keys";

export function useStaff() {
  return useQuery({
    queryKey: staffKeys.list(),
    queryFn: getStaffClient,
    staleTime: 5 * 60 * 1000,
    // Always refetch when the Staff menu is (re)opened so the permission
    // allowance reflects the latest approved LeaveRequest rows immediately
    // (e.g. right after a leave is approved and the balance decreases).
    refetchOnMount: "always",
  });
}
