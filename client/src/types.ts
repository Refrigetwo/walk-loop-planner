export type Location = {
  lng: number;
  lat: number;
};

export type PublicConfig = {
  amapJsKey: string;
  amapJsSecurityCode: string;
  appVersion: string;
  defaults: {
    targetDistanceKm: number;
    minDistanceKm: number;
    maxDistanceKm: number;
    distanceStepKm: number;
  };
};

export type HealthStatus = {
  status: string;
  version: string;
  checks: {
    amapJsKey: boolean;
    amapJsSecurityCode: boolean;
    amapWebServiceKey: boolean;
  };
};

export type Preferences = {
  avoidMainRoads: boolean;
  preferGreen: boolean;
  randomness: number;
  routeShape: 'simple' | 'balanced' | 'explore';
};

export type PlaceSearchResult = {
  id: string;
  name: string;
  district: string;
  address: string;
  location: Location;
};

export type RouteCandidate = {
  id: string;
  label: 'recommended';
  labelText: string;
  distanceMeters: number;
  durationMinutes: number;
  polyline: Location[];
  summary: string;
  warnings: string[];
};

export type RouteGenerateResponse = {
  routes: RouteCandidate[];
  meta: {
    targetDistanceKm: number;
    distanceRangeMeters: [number, number];
    attempts: number;
    relaxed: boolean;
    debugAttempts?: RouteDebugAttempt[];
  };
};

export type RouteDebugAttempt = {
  attempt: number;
  status: 'accepted' | 'near_miss' | 'out_of_range' | 'edge_mismatch';
  reason: string;
  distanceMeters: number;
  durationMinutes: number;
  plannedWidthMeters: number;
  plannedHeightMeters: number;
  plannedPerimeterMeters: number;
  accessMeters: number;
  angle: number;
  edgeFitMaxMeters: number;
  cleanedSpurMeters: number;
  score?: number;
  selected: boolean;
  framePolyline: Location[];
  routePolyline: Location[];
};

export type ApiError = {
  code: string;
  message: string;
};
