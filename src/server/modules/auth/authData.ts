// src/server/modules/auth/authData.ts
import type { AppUser, SessionUser } from "@/shared/types";

export function toSessionUser(user: AppUser): SessionUser {
  return {
    id: user.id,
    staffId: user.staffId,
    username: user.username,
    email: user.email,
    role: user.role,
    name: user.name,
  };
}

export function normalizeCredential(value: string) {
  return value.trim().toLowerCase();
}
