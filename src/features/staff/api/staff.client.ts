import type { StaffMember } from "@/shared/types";

export async function getStaffClient(): Promise<StaffMember[]> {
  const response = await fetch("/api/v1/staff", {
    method: "GET",
    credentials: "include",
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error("Failed to fetch staff");
  }

  const result = await response.json();

  return result.staff as StaffMember[];
}
