// src/server/modules/attendance/utils/validateLocation.ts
// Server-side validation of GPS data reported by the employee's browser.
//
// The frontend location is never trusted blindly: coordinates are range-checked,
// the reported accuracy must meet the configured limit, and the distance to the
// office must be inside the allowed radius.

import { calculateDistance } from "./distance";

export type LocationPayload = {
  latitude: number;
  longitude: number;
  accuracy: number;
};

export type OfficeGeofence = {
  latitude: number;
  longitude: number;
  allowedRadiusMeters: number;
  maxAccuracyMeters: number;
};

export enum LocationValidationCode {
  INVALID_COORDINATES = "INVALID_COORDINATES",
  LOCATION_INACCURATE = "LOCATION_INACCURATE",
  OUTSIDE_OFFICE_RADIUS = "OUTSIDE_OFFICE_RADIUS",
}

export type LocationValidationResult =
  | {
      ok: true;
      distanceMeters: number;
      accuracyMeters: number;
    }
  | {
      ok: false;
      code: LocationValidationCode;
      message: string;
    };

/**
 * Validate the reported location against the office geofence.
 * Returns the accepted distance in meters, or a rejection reason.
 */
export function validateLocation(
  payload: LocationPayload,
  office: OfficeGeofence
): LocationValidationResult {
  const { latitude, longitude, accuracy } = payload;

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
      code: LocationValidationCode.INVALID_COORDINATES,
      message: "Invalid location coordinates were reported.",
    };
  }

  // 2. GPS accuracy must meet the configured maximum
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > office.maxAccuracyMeters) {
    return {
      ok: false,
      code: LocationValidationCode.LOCATION_INACCURATE,
      message: `Your GPS accuracy is too low (±${Math.round(Number.isFinite(accuracy) ? accuracy : 0)}m). Please move near a window or try again.`,
    };
  }

  // 3. Distance from the office must be within the allowed radius
  const distanceMeters = calculateDistance(
    { latitude, longitude },
    { latitude: office.latitude, longitude: office.longitude }
  );

  if (distanceMeters > office.allowedRadiusMeters) {
    return {
      ok: false,
      code: LocationValidationCode.OUTSIDE_OFFICE_RADIUS,
      message:
        "You are outside the allowed office attendance area. Please move closer to the office and try again.",
    };
  }

  return { ok: true, distanceMeters, accuracyMeters: accuracy };
}