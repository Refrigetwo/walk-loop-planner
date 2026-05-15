export type Location = {
  lng: number;
  lat: number;
};

const EARTH_RADIUS_METERS = 6371000;

export function normalizeLocation(location: Location, decimals: number): Location {
  const factor = 10 ** decimals;

  return {
    lng: Math.round(location.lng * factor) / factor,
    lat: Math.round(location.lat * factor) / factor
  };
}

export function destinationPoint(origin: Location, distanceMeters: number, bearingDegrees: number): Location {
  const bearing = toRadians(bearingDegrees);
  const lat1 = toRadians(origin.lat);
  const lng1 = toRadians(origin.lng);
  const angularDistance = distanceMeters / EARTH_RADIUS_METERS;

  const lat2 = Math.asin(
    Math.sin(lat1) * Math.cos(angularDistance)
    + Math.cos(lat1) * Math.sin(angularDistance) * Math.cos(bearing)
  );
  const lng2 = lng1 + Math.atan2(
    Math.sin(bearing) * Math.sin(angularDistance) * Math.cos(lat1),
    Math.cos(angularDistance) - Math.sin(lat1) * Math.sin(lat2)
  );

  return {
    lng: roundCoord(toDegrees(lng2)),
    lat: roundCoord(toDegrees(lat2))
  };
}

export function haversineMeters(a: Location, b: Location): number {
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;

  return 2 * EARTH_RADIUS_METERS * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

function toRadians(degrees: number) {
  return degrees * Math.PI / 180;
}

function toDegrees(radians: number) {
  return radians * 180 / Math.PI;
}

function roundCoord(value: number) {
  return Math.round(value * 1_000_000) / 1_000_000;
}
