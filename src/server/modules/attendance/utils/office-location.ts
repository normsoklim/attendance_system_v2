// src/server/modules/attendance/utils/office-location.ts
// Single source of truth for the only allowed office attendance location.
// All check-in / check-out logic (mobile GPS, QR scan, face recognition,
// quick button, early check-out) must be recorded at this location only.

import type { AttendanceLocation } from "@/shared/types";
import { calculateDistance } from "./distance";

/**
 * The only office location where attendance can be recorded.
 * Coordinates are the Connexion office location on Google Maps:
 * https://www.google.com/maps?q=11.552204525270751,104.94369984712988
 */
export const OFFICE_LOCATION = {
  name: "Connexion",
  latitude: 11.552204525270751,
  longitude: 104.94369984712988,
  /**
   * Allowed radius in meters. Indoor phone GPS is imprecise (often ±100–150m),
   * so this is a building-level geofence rather than a few meters — large enough
   * to accept a check-in from inside the office, small enough to reject anyone
   * who is genuinely away from the premises.
   */
  allowedRadiusMeters: 150,
  /**
   * Maximum acceptable GPS accuracy (the reported ± radius) in meters.
   * Indoor office devices commonly report 100–200m accuracy, so this is kept
   * lenient; the actual position is still constrained by `allowedRadiusMeters`.
   */
  maxAccuracyMeters: 200,
} as const;

/** Validation result for a reported location against the office geofence. */
export type OfficeLocationValidationResult =
  | { ok: true; distanceMeters: number }
  | { ok: false; code: "INVALID_COORDINATES" | "LOCATION_INACCURATE" | "OUTSIDE_OFFICE_RADIUS"; message: string };

/**
 * Validate a reported GPS location against the single allowed office location.
 * Returns the accepted distance in meters, or a rejection reason.
 */
export function validateOfficeLocation(
  latitude: number,
  longitude: number,
  accuracy?: number
): OfficeLocationValidationResult {
  // 1. Coordinate range checks
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return {
      ok: false,
      code: "INVALID_COORDINATES",
      message: "Invalid location coordinates were reported.",
    };
  }

  // 2. GPS accuracy must meet the configured maximum
  if (accuracy !== undefined && (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > OFFICE_LOCATION.maxAccuracyMeters)) {
    return {
      ok: false,
      code: "LOCATION_INACCURATE",
      message: `Your GPS accuracy is too low (±${Math.round(Number.isFinite(accuracy) ? accuracy : 0)}m). Please move near a window or try again.`,
    };
  }

  // 3. Distance from the allowed office must be within the allowed radius
  const distanceMeters = calculateDistance(
    { latitude, longitude },
    { latitude: OFFICE_LOCATION.latitude, longitude: OFFICE_LOCATION.longitude }
  );

  if (distanceMeters > OFFICE_LOCATION.allowedRadiusMeters) {
    return {
      ok: false,
      code: "OUTSIDE_OFFICE_RADIUS",
      message:
        "You are outside the allowed office attendance area. Please move closer to the office and try again.",
    };
  }

  return { ok: true, distanceMeters };
}

/** Build the notification location payload for an accepted GPS fix. */
export function buildVerifiedAttendanceLocation(
  location: { latitude: number; longitude: number; accuracy?: number },
  distanceMeters?: number
): AttendanceLocation {
  const distance =
    distanceMeters ??
    calculateDistance(
      { latitude: location.latitude, longitude: location.longitude },
      { latitude: OFFICE_LOCATION.latitude, longitude: OFFICE_LOCATION.longitude }
    );

  return {
    latitude: location.latitude,
    longitude: location.longitude,
    accuracyM:
      location.accuracy !== undefined && Number.isFinite(location.accuracy)
        ? Math.round(location.accuracy)
        : undefined,
    nearestName: OFFICE_LOCATION.name,
    distanceM: Math.round(distance),
    insideApprovedArea: true,
    source: "gps",
    verifiedAt: new Date().toISOString(),
  };
}
