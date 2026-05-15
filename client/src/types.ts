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
};

export type RouteCandidate = {
  id: string;
  label: 'quiet' | 'green' | 'random';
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
  };
};

export type ApiError = {
  code: string;
  message: string;
};
