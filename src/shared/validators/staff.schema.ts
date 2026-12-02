// src/shared/validators/staff.schema.ts
//
// Validation for staff / employee management endpoints.
// Role assignment is allow-listed; ordinary users can never assign elevated
// roles (admin / super_admin / boss / hr) to themselves.
import { z } from "zod";
import {
  emailSchema,
  isoDateSchema,
  optionalEmailSchema,
  phoneSchema,
  safeTextSchema,
  userRoleSchema,
} from "./common.schema";

export const employmentStatusSchema = z.enum([
  "active",
  "on_leave",
  "suspended",
  "terminated",
]);

export const employeeTypeSchema = z.enum(["employee", "intern"]);

// Roles an administrator may assign through the staff API.
export const assignableRoleSchema = userRoleSchema;

// Base staff object (no refinements) so `.partial()` can be derived safely.
// In Zod 4 `.partial()` cannot be used on a schema that contains refinements.
export const staffBaseSchema = z.object({
  fullName: safeTextSchema,
  email: optionalEmailSchema,
  phone: phoneSchema.optional(),
  departmentId: z.string().trim().max(64).optional(),
  position: z.string().trim().max(120).optional(),
  employmentStatus: employmentStatusSchema.default("active"),
  employeeType: employeeTypeSchema.optional(),
  role: assignableRoleSchema.optional(),
  startDate: isoDateSchema.optional(),
  endDate: isoDateSchema.optional(),
});

// A full staff create payload (adds the date-order refinement).
export const staffSchema = staffBaseSchema.refine(
  (v) => !v.startDate || !v.endDate || v.endDate >= v.startDate,
  { message: "End date must be on or after start date.", path: ["endDate"] }
);

// Partial update — every field optional (derived from the base, no refine).
export const staffUpdateSchema = staffBaseSchema.partial();

// `GET /api/v1/staff?role=...`
export const staffQuerySchema = z.object({
  role: userRoleSchema.optional(),
});

export type StaffInput = z.infer<typeof staffSchema>;
export type StaffUpdateInput = z.infer<typeof staffUpdateSchema>;