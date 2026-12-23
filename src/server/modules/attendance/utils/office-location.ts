// src/server/modules/attendance/utils/office-location.ts
// Source of truth for the allowed office attendance locations.
// All check-in / check-out logic (mobile GPS, QR scan, face recognition,
// quick button, early check-out) must be recorded at one of these locations.

import type { AttendanceLocation } from "@/shared/types";
import { calculateDistance } from "./distance";

/**
 * Allowed office locations where attendance can be recorded.
 * A check-in / check-out is accepted if the reported GPS fix is within the
 * allowed radius of ANY of these locations.
 */
export const OFFICE_LOCATIONS = [
  {
    name: "Ann & Associates Law Firm",
    latitude: 11.595981226281483,
    longitude: 104.92787580296346,
    allowedRadiusMeters: 150,
  },
  {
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
  },
] as const;

/** Maximum acceptable GPS accuracy (the reported ± radius) in meters. */
export const MAX_ACCURACY_METERS = 200;

/** Validation result for a reported location against the office geofence. */
export type OfficeLocationValidationResult =
  | { ok: true; distanceMeters: number; nearestName: string }
  | {
      ok: false;
      code:
        | "INVALID_COORDINATES"
        | "LOCATION_INACCURATE"
        | "OUTSIDE_OFFICE_RADIUS";
      message: string;
    };

/**
 * Validate a reported GPS location against all allowed office locations.
 * Returns the accepted distance and nearest location name, or a rejection reason.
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
  if (
    accuracy !== undefined &&
    (!Number.isFinite(accuracy) ||
      accuracy < 0 ||
      accuracy > MAX_ACCURACY_METERS)
  ) {
    return {
      ok: false,
      code: "LOCATION_INACCURATE",
      message: `Your GPS accuracy is too low (±${Math.round(
        Number.isFinite(accuracy) ? accuracy : 0
      )}m). Please move near a window or try again.`,
    };
  }

  // 3. Distance from each allowed office must be within the allowed radius
  //    Accept if within radius of ANY location.
  let bestDistance = Infinity;
  let nearestName = "";

  for (const office of OFFICE_LOCATIONS) {
    const distanceMeters = calculateDistance(
      { latitude, longitude },
      { latitude: office.latitude, longitude: office.longitude }
    );

    if (distanceMeters < bestDistance) {
      bestDistance = distanceMeters;
      nearestName = office.name;
    }

    if (distanceMeters <= office.allowedRadiusMeters) {
      return { ok: true, distanceMeters, nearestName: office.name };
    }
  }

  return {
    ok: false,
    code: "OUTSIDE_OFFICE_RADIUS",
    message:
      "You are outside the allowed office attendance area. Please move closer to the office and try again.",
  };
}

/** Build the notification location payload for an accepted GPS fix. */
export function buildVerifiedAttendanceLocation(
  location: { latitude: number; longitude: number; accuracy?: number },
  distanceMeters?: number,
  nearestName?: string
): AttendanceLocation {
  const distance =
    distanceMeters ??
    calculateDistance(
      { latitude: location.latitude, longitude: location.longitude },
      {
        latitude: OFFICE_LOCATIONS[0].latitude,
        longitude: OFFICE_LOCATIONS[0].longitude,
      }
    );

  return {
    latitude: location.latitude,
    longitude: location.longitude,
    accuracyM:
      location.accuracy !== undefined && Number.isFinite(location.accuracy)
        ? Math.round(location.accuracy)
        : undefined,
    nearestName: nearestName ?? OFFICE_LOCATIONS[0].name,
    distanceM: Math.round(distance),
    insideApprovedArea: true,
    source: "gps",
    verifiedAt: new Date().toISOString(),
  };
}
