// src/shared/validators/attendance.schema.ts
//
// Validation for attendance scanning and correction requests.
// The client never decides its own authorization or attendance status — these
// schemas only validate request shape and value ranges.
import { z } from "zod";
import { isoDateSchema, multilineTextSchema } from "./common.schema";

// Scan categories used by the QR codes.
export const scanCategorySchema = z.enum([
  "check_in",
  "lunch_out",
  "afternoon_in",
  "check_out",
]);

// GPS coordinate ranges.
export const latitudeSchema = z
  .number()
  .min(-90, "Latitude must be between -90 and 90.")
  .max(90, "Latitude must be between -90 and 90.");

export const longitudeSchema = z
  .number()
  .min(-180, "Longitude must be between -180 and 180.")
  .max(180, "Longitude must be between -180 and 180.");

// A mobile GPS attendance scan payload.
export const gpsAttendanceSchema = z.object({
  staffId: z.string().trim().min(1).max(64),
  attendanceToken: z.string().trim().max(2048).optional(),
  category: scanCategorySchema.optional(),
  latitude: latitudeSchema,
  longitude: longitudeSchema,
  accuracy: z.number().min(0).optional(),
  timestamp: z.string().datetime({ offset: true }).optional(),
});

// Attendance correction request.
export const attendanceCorrectionSchema = z.object({
  staffId: z.string().trim().min(1).max(64),
  date: isoDateSchema,
  reason: multilineTextSchema,
  // Optional corrected scan times (HH:MM or ISO). Free-form but bounded.
  morningIn: z.string().trim().max(40).optional(),
  lunchOut: z.string().trim().max(40).optional(),
  afternoonIn: z.string().trim().max(40).optional(),
  endOut: z.string().trim().max(40).optional(),
});

// `GET /api/v1/attendance/history?startDate=&endDate=`
export const attendanceHistoryQuerySchema = z.object({
  startDate: isoDateSchema.optional(),
  endDate: isoDateSchema.optional(),
});

export type GpsAttendanceInput = z.infer<typeof gpsAttendanceSchema>;
export type AttendanceCorrectionInput = z.infer<typeof attendanceCorrectionSchema>;