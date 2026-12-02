// src/shared/validators/profile.schema.ts
//
// Validation for profile and department information.
import { z } from "zod";
import {
  isoDateSchema,
  optionalEmailSchema,
  optionalTextSchema,
  phoneSchema,
  safeTextSchema,
} from "./common.schema";
import { employeeTypeSchema, employmentStatusSchema } from "./staff.schema";

export const profileSchema = z.object({
  name: safeTextSchema,
  email: optionalEmailSchema,
  phone: phoneSchema.optional(),
  position: optionalTextSchema,
  employeeType: employeeTypeSchema.optional(),
  employmentStatus: employmentStatusSchema.optional(),
  startDate: isoDateSchema.optional(),
  endDate: isoDateSchema.optional(),
  photoUrl: z.string().trim().max(2048).url("Invalid photo URL.").optional().or(z.literal("")),
});

export const profileUpdateSchema = profileSchema.partial();

// Department create/update.
export const departmentSchema = z.object({
  name: safeTextSchema,
  description: z.string().trim().max(1000).optional(),
  sortOrder: z.number().int().min(0).optional(),
});

export const departmentUpdateSchema = departmentSchema.partial();

// `GET /api/v1/profiles?userId=`
export const profileQuerySchema = z.object({
  userId: z.string().trim().max(64).optional(),
});

export type ProfileInput = z.infer<typeof profileSchema>;
export type DepartmentInput = z.infer<typeof departmentSchema>;