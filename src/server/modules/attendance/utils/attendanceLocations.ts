// src/server/modules/attendance/utils/attendanceLocations.ts
// Allowed office locations where attendance can be recorded. Mirrors
// OFFICE_LOCATIONS in ./office-location.ts (the server-side source of truth
// used for validation).
export const ATTENDANCE_LOCATIONS = [
  {
    name: "Ann & Associates Law Firm",
    lat: 11.595981226281483,
    lng: 104.92787580296346,
    radiusM: 150,
  },
  {
    name: "Connexion",
    lat: 11.552204525270751,
    lng: 104.94369984712988,
    radiusM: 150,
  },
] as const;

export function getDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
) {
  const R = 6_371_000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function getNearestAttendanceLocation(lat: number, lng: number) {
  return ATTENDANCE_LOCATIONS.map((location) => ({
    ...location,
    distance: getDistanceMeters(lat, lng, location.lat, location.lng),
  })).sort((a, b) => a.distance - b.distance)[0];
}
