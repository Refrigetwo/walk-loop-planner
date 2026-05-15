import type { AmapClient, WalkingRoute } from '../clients/amapClient.js';
import { getDistanceRange } from './distanceRange.js';
import { AppError } from '../utils/errors.js';
import { destinationPoint, haversineMeters, type Location } from '../utils/geo.js';

export type RouteMode = 'loop' | 'point_to_point';

export type RouteRequest = {
  origin: Location;
  targetDistanceKm: number;
  mode: RouteMode;
  preferences: {
    avoidMainRoads: boolean;
    preferGreen: boolean;
    randomness: number;
  };
  relaxed: boolean;
};

type RouteLabel = 'quiet' | 'green' | 'random';

type GeneratedRoute = {
  id: string;
  label: RouteLabel;
  labelText: string;
  distanceMeters: number;
  durationMinutes: number;
  polyline: Location[];
  summary: string;
  warnings: string[];
};

export type GenerateRoutesResponse = {
  routes: GeneratedRoute[];
  meta: {
    targetDistanceKm: number;
    distanceRangeMeters: [number, number];
    attempts: number;
    relaxed: boolean;
  };
};

export function parseRouteRequest(input: unknown): RouteRequest {
  if (!input || typeof input !== 'object') {
    throw new AppError('VALIDATION_ERROR', 'Request body is required.', 400);
  }

  const body = input as Partial<RouteRequest>;
  const origin = parseLocation(body.origin);
  const targetDistanceKm = Number(body.targetDistanceKm);
  const mode = body.mode || 'loop';

  if (mode !== 'loop') {
    throw new AppError('VALIDATION_ERROR', 'Only loop mode is supported in v1.', 400);
  }

  if (!Number.isFinite(targetDistanceKm) || targetDistanceKm < 1 || targetDistanceKm > 5) {
    throw new AppError('VALIDATION_ERROR', 'targetDistanceKm must be between 1 and 5.', 400);
  }

  const preferences = (body.preferences || {}) as Partial<RouteRequest['preferences']>;
  const randomness = Number(preferences.randomness ?? 0.6);

  if (!Number.isFinite(randomness) || randomness < 0 || randomness > 1) {
    throw new AppError('VALIDATION_ERROR', 'preferences.randomness must be between 0 and 1.', 400);
  }

  return {
    origin,
    targetDistanceKm,
    mode,
    preferences: {
      avoidMainRoads: Boolean(preferences.avoidMainRoads),
      preferGreen: Boolean(preferences.preferGreen),
      randomness
    },
    relaxed: Boolean(body.relaxed)
  };
}

export async function generateRoutes(request: RouteRequest, amapClient: AmapClient): Promise<GenerateRoutesResponse> {
  const range = getDistanceRange(request.targetDistanceKm, request.relaxed);
  const labels: RouteLabel[] = ['quiet', 'green', 'random'];
  const routes: GeneratedRoute[] = [];
  let attempts = 0;

  for (const label of labels) {
    const route = await findRouteForLabel(request, range, label, amapClient, attempts);
    attempts = route.nextAttempt;
    routes.push(route.generatedRoute);
  }

  return {
    routes,
    meta: {
      targetDistanceKm: request.targetDistanceKm,
      distanceRangeMeters: [range.minMeters, range.maxMeters] as [number, number],
      attempts,
      relaxed: request.relaxed
    }
  };
}

async function findRouteForLabel(
  request: RouteRequest,
  range: { minMeters: number; maxMeters: number },
  label: RouteLabel,
  amapClient: AmapClient,
  startAttempt: number
) {
  const maxAttemptsPerLabel = 4;
  let best: { route: WalkingRoute; score: number } | null = null;
  let attempts = startAttempt;

  for (let i = 0; i < maxAttemptsPerLabel; i += 1) {
    attempts += 1;
    const waypoints = createLoopWaypoints(request, label, attempts);
    const walking = await stitchWalkingRoute(request.origin, waypoints, amapClient);
    const distanceScore = Math.abs(walking.distanceMeters - request.targetDistanceKm * 1000);

    if (walking.distanceMeters >= range.minMeters && walking.distanceMeters <= range.maxMeters) {
      return {
        generatedRoute: toGeneratedRoute(label, walking, attempts),
        nextAttempt: attempts
      };
    }

    if (!best || distanceScore < best.score) {
      best = { route: walking, score: distanceScore };
    }
  }

  if (!best) {
    throw new AppError('NO_ROUTE_FOUND', 'No walking route found within the target distance range.', 404);
  }

  throw new AppError('NO_ROUTE_FOUND', 'No walking route found within the target distance range.', 404);
}

function createLoopWaypoints(request: RouteRequest, label: RouteLabel, seed: number) {
  const targetMeters = request.targetDistanceKm * 1000;
  const baseRadius = targetMeters / (label === 'random' ? 4.8 : 5.4);
  const randomness = request.preferences.randomness;
  const angle = seededAngle(seed, label, randomness);
  const spread = label === 'quiet' ? 80 : label === 'green' ? 120 : 150;
  const radiusJitter = 1 + (pseudoRandom(seed + 13) - 0.5) * randomness * 0.6;
  const radius = Math.max(120, baseRadius * radiusJitter);

  const pointA = destinationPoint(request.origin, radius, angle - spread / 2);
  const pointB = destinationPoint(request.origin, radius, angle + spread / 2);

  if (haversineMeters(pointA, pointB) < 80) {
    return [destinationPoint(request.origin, radius, angle)];
  }

  return [pointA, pointB];
}

async function stitchWalkingRoute(origin: Location, waypoints: Location[], amapClient: AmapClient): Promise<WalkingRoute> {
  const points = [origin, ...waypoints, origin];
  const route: WalkingRoute = {
    distanceMeters: 0,
    durationMinutes: 0,
    polyline: []
  };

  for (let i = 0; i < points.length - 1; i += 1) {
    const segment = await amapClient.walkingRoute(points[i], points[i + 1]);
    route.distanceMeters += segment.distanceMeters;
    route.durationMinutes += segment.durationMinutes;
    route.polyline.push(...dedupeJoin(route.polyline, segment.polyline));
  }

  return route;
}

function toGeneratedRoute(label: RouteLabel, route: WalkingRoute, index: number, warnings: string[] = []): GeneratedRoute {
  const labelText = getLabelText(label);
  const distanceKm = route.distanceMeters / 1000;

  return {
    id: `route_${index}_${label}`,
    label,
    labelText,
    distanceMeters: Math.round(route.distanceMeters),
    durationMinutes: Math.max(1, Math.round(route.durationMinutes)),
    polyline: route.polyline,
    summary: `约 ${distanceKm.toFixed(1)}km · ${Math.max(1, Math.round(route.durationMinutes))}分钟`,
    warnings
  };
}

function getLabelText(label: RouteLabel) {
  if (label === 'quiet') {
    return '偏安静';
  }

  if (label === 'green') {
    return '偏绿道';
  }

  return '更随机';
}

function dedupeJoin(existing: Location[], next: Location[]) {
  const first = next[0];
  const last = existing.at(-1);

  if (first && last && first.lng === last.lng && first.lat === last.lat) {
    return next.slice(1);
  }

  return next;
}

function seededAngle(seed: number, label: RouteLabel, randomness: number) {
  const offset = label === 'quiet' ? 15 : label === 'green' ? 135 : 255;
  return (offset + pseudoRandom(seed) * 360 * (0.35 + randomness * 0.65)) % 360;
}

function pseudoRandom(seed: number) {
  const value = Math.sin(seed * 9301 + 49297) * 233280;
  return value - Math.floor(value);
}

function parseLocation(input: unknown) {
  if (!input || typeof input !== 'object') {
    throw new AppError('VALIDATION_ERROR', 'origin is required.', 400);
  }

  const location = input as { lng?: unknown; lat?: unknown };
  const lng = Number(location.lng);
  const lat = Number(location.lat);

  if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    throw new AppError('VALIDATION_ERROR', 'origin must contain valid lng and lat.', 400);
  }

  return { lng, lat };
}
