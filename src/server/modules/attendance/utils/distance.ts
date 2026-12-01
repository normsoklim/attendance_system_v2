// src/server/modules/attendance/utils/distance.ts
// Haversine distance calculation between two GPS coordinates.
// Returns the distance in meters.

export type Coordinates = {
  latitude: number;
  longitude: number;
};

const EARTH_RADIUS_METERS = 6_371_000;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Calculate the great-circle distance between two coordinates in meters.
 */
export function calculateDistance(employee: Coordinates, office: Coordinates): number {
  const latitudeDifference = toRadians(office.latitude - employee.latitude);
  const longitudeDifference = toRadians(office.longitude - employee.longitude);

  const a =
    Math.sin(latitudeDifference / 2) ** 2 +
    Math.cos(toRadians(employee.latitude)) *
      Math.cos(toRadians(office.latitude)) *
      Math.sin(longitudeDifference / 2) ** 2;

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

  return EARTH_RADIUS_METERS * c;
}