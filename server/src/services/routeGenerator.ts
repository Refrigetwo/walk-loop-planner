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
  const startedAt = Date.now();

  logRouteProgress('start', {
    origin: request.origin,
    targetDistanceKm: request.targetDistanceKm,
    distanceRangeMeters: [range.minMeters, range.maxMeters],
    relaxed: request.relaxed,
    preferences: request.preferences
  });

  for (const label of labels) {
    const route = await findRouteForLabel(request, range, label, amapClient, attempts);
    attempts = route.nextAttempt;
    routes.push(route.generatedRoute);
  }

  logRouteProgress('done', {
    attempts,
    durationMs: Date.now() - startedAt,
    routes: routes.map((route) => ({
      id: route.id,
      label: route.label,
      distanceMeters: route.distanceMeters,
      durationMinutes: route.durationMinutes,
      warnings: route.warnings
    }))
  });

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
  const maxAttemptsPerLabel = 6;
  const candidates: Array<{
    route: WalkingRoute;
    quality: RouteQuality;
    distanceScore: number;
    attempt: number;
  }> = [];
  let attempts = startAttempt;

  logRouteProgress('label:start', { label, startAttempt });

  for (let i = 0; i < maxAttemptsPerLabel; i += 1) {
    attempts += 1;
    const waypoints = createLoopWaypoints(request, label, attempts);
    logRouteProgress('candidate:request', {
      label,
      attempt: attempts,
      strategy: attempts % 3 === 0 ? 'random-fallback' : 'frame',
      waypointCount: waypoints.length
    });
    const walking = await stitchWalkingRoute(request.origin, waypoints, amapClient);
    const distanceScore = Math.abs(walking.distanceMeters - request.targetDistanceKm * 1000);
    const inRange = walking.distanceMeters >= range.minMeters && walking.distanceMeters <= range.maxMeters;

    logRouteProgress('candidate:response', {
      label,
      attempt: attempts,
      distanceMeters: Math.round(walking.distanceMeters),
      durationMinutes: walking.durationMinutes,
      inRange,
      distanceScore: Math.round(distanceScore)
    });

    if (inRange) {
      const quality = calculateRouteQuality(walking.polyline);
      logRouteProgress('candidate:quality', {
        label,
        attempt: attempts,
        quality,
        score: Math.round(scoreCandidate({ quality, distanceScore }))
      });
      candidates.push({
        route: walking,
        quality,
        distanceScore,
        attempt: attempts
      });
    }
  }

  if (candidates.length < 2) {
    logRouteProgress('fallback:start', {
      label,
      reason: 'not_enough_in_range_candidates',
      candidates: candidates.length
    });

    for (let i = 0; i < 3; i += 1) {
      attempts += 1;
      const waypoints = createRandomFallbackWaypoints(request, label, attempts);
      logRouteProgress('candidate:request', {
        label,
        attempt: attempts,
        strategy: 'extra-random-fallback',
        waypointCount: waypoints.length
      });
      const walking = await stitchWalkingRoute(request.origin, waypoints, amapClient);
      const distanceScore = Math.abs(walking.distanceMeters - request.targetDistanceKm * 1000);
      const inRange = walking.distanceMeters >= range.minMeters && walking.distanceMeters <= range.maxMeters;

      logRouteProgress('candidate:response', {
        label,
        attempt: attempts,
        distanceMeters: Math.round(walking.distanceMeters),
        durationMinutes: walking.durationMinutes,
        inRange,
        distanceScore: Math.round(distanceScore)
      });

      if (inRange) {
        const quality = calculateRouteQuality(walking.polyline);
        logRouteProgress('candidate:quality', {
          label,
          attempt: attempts,
          quality,
          score: Math.round(scoreCandidate({ quality, distanceScore }))
        });
        candidates.push({
          route: walking,
          quality,
          distanceScore,
          attempt: attempts
        });
      }
    }
  }

  if (candidates.length === 0) {
    logRouteProgress('label:failed', {
      label,
      attempts,
      reason: 'no_in_range_candidates'
    });
    throw new AppError('NO_ROUTE_FOUND', 'No walking route found within the target distance range.', 404);
  }

  const acceptable = candidates.filter((candidate) => candidate.quality.backtrackMeters < 300);
  const pool = acceptable.length > 0 ? acceptable : candidates;
  const selected = pool.sort((a, b) => {
    const scoreA = scoreCandidate(a);
    const scoreB = scoreCandidate(b);
    return scoreA - scoreB;
  })[0];
  const warnings = selected.quality.backtrackMeters >= 200 ? ['路线包含少量折返路段'] : [];

  logRouteProgress('label:selected', {
    label,
    attempts,
    candidates: candidates.length,
    acceptable: acceptable.length,
    selectedAttempt: selected.attempt,
    distanceMeters: Math.round(selected.route.distanceMeters),
    quality: selected.quality,
    score: Math.round(scoreCandidate(selected)),
    warnings
  });

  return {
    generatedRoute: toGeneratedRoute(label, selected.route, selected.attempt, warnings),
    nextAttempt: attempts
  };
}

function createLoopWaypoints(request: RouteRequest, label: RouteLabel, seed: number) {
  const targetMeters = request.targetDistanceKm * 1000;
  const randomness = request.preferences.randomness;
  const angle = frameAngle(seed, label, randomness);
  const frame = createFrameCandidate(targetMeters, label, seed, randomness);
  const center = destinationPoint(request.origin, frame.forwardOffsetMeters, angle);
  const forward = destinationPoint(center, frame.heightMeters / 2, angle);
  const back = destinationPoint(center, frame.heightMeters / 2, angle + 180);
  const forwardLeft = destinationPoint(forward, frame.widthMeters / 2, angle - 90);
  const forwardRight = destinationPoint(forward, frame.widthMeters / 2, angle + 90);
  const backLeft = destinationPoint(back, frame.widthMeters / 2, angle - 90);
  const backRight = destinationPoint(back, frame.widthMeters / 2, angle + 90);

  if (seed % 3 === 0) {
    return createRandomFallbackWaypoints(request, label, seed);
  }

  if (seed % 2 === 0) {
    return [forwardLeft, forwardRight, backRight, backLeft];
  }

  return [forwardRight, backRight, backLeft, forwardLeft];
}

function createFrameCandidate(targetMeters: number, label: RouteLabel, seed: number, randomness: number) {
  const perimeterScaleOptions = [0.22, 0.27, 0.32];
  const perimeterScale = perimeterScaleOptions[seed % perimeterScaleOptions.length] + (label === 'random' ? 0.02 : label === 'green' ? 0.01 : 0);
  const widthRatio = label === 'random' ? 0.58 : label === 'green' ? 0.66 : 0.74;
  const jitter = 1 + (pseudoRandom(seed + 21) - 0.5) * randomness * 0.35;
  const widthMeters = Math.max(180, targetMeters * perimeterScale * widthRatio * jitter);
  const heightMeters = Math.max(220, targetMeters * perimeterScale * (2 - widthRatio) / 1.25 / jitter);

  return {
    widthMeters,
    heightMeters,
    forwardOffsetMeters: Math.max(80, heightMeters * 0.12)
  };
}

function createRandomFallbackWaypoints(request: RouteRequest, label: RouteLabel, seed: number) {
  const targetMeters = request.targetDistanceKm * 1000;
  const baseRadius = targetMeters / 5.2;
  const angle = frameAngle(seed, label, request.preferences.randomness);
  const spread = label === 'quiet' ? 95 : label === 'green' ? 120 : 150;
  const radius = Math.max(140, baseRadius * (1 + (pseudoRandom(seed + 13) - 0.5) * 0.25));
  const pointA = destinationPoint(request.origin, radius, angle - spread / 2);
  const pointB = destinationPoint(request.origin, radius, angle + spread / 2);

  if (haversineMeters(pointA, pointB) < 100) {
    return [destinationPoint(request.origin, radius, angle)];
  }

  return [pointA, pointB];
}

function frameAngle(seed: number, label: RouteLabel, randomness: number) {
  const cardinal = [0, 90, 180, 270];
  const base = cardinal[(seed + (label === 'green' ? 1 : label === 'random' ? 2 : 0)) % cardinal.length];
  const rotation = (pseudoRandom(seed + 31) - 0.5) * (12 + randomness * 18);
  return base + rotation;
}

function scoreCandidate(candidate: { quality: RouteQuality; distanceScore: number }) {
  const quality = candidate.quality;
  const backtrackPenalty = quality.backtrackMeters >= 300
    ? 10000 + quality.backtrackMeters * 20
    : quality.backtrackMeters >= 200
      ? quality.backtrackMeters * 12
      : quality.backtrackMeters * 5;
  const straightReward = Math.min(900, quality.longStraightMeters * 2.2 + quality.veryLongStraightMeters * 1.8);
  const compactPenalty = Math.max(0, 0.18 - quality.spreadRatio) * 2200;
  const turnPenalty = quality.turnCount * 22;
  const tinySegmentPenalty = quality.shortSegmentCount * 10;

  return candidate.distanceScore * 0.35
    + backtrackPenalty
    + turnPenalty
    + tinySegmentPenalty
    + compactPenalty
    - straightReward;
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

type RouteQuality = {
  backtrackMeters: number;
  longStraightMeters: number;
  veryLongStraightMeters: number;
  turnCount: number;
  shortSegmentCount: number;
  spreadRatio: number;
};

function calculateRouteQuality(polyline: Location[]): RouteQuality {
  const segments = buildSegments(polyline);
  const backtrackMeters = calculateBacktrackMeters(segments);
  const straight = calculateStraightStats(segments);
  const bounds = calculateBounds(segments);

  return {
    backtrackMeters,
    longStraightMeters: straight.longStraightMeters,
    veryLongStraightMeters: straight.veryLongStraightMeters,
    turnCount: straight.turnCount,
    shortSegmentCount: segments.filter((segment) => segment.lengthMeters < 25).length,
    spreadRatio: bounds.spreadRatio
  };
}

function calculateBacktrackMeters(segments: ProjectedSegment[]) {
  let score = 0;

  for (let i = 0; i < segments.length; i += 1) {
    const current = segments[i];

    if (isNearRouteEnd(current)) {
      continue;
    }

    for (let j = i + 3; j < segments.length; j += 1) {
      const other = segments[j];

      if (isNearRouteEnd(other)) {
        continue;
      }

      const directionSimilarity = Math.abs(current.unitX * other.unitX + current.unitY * other.unitY);
      if (directionSimilarity < 0.72) {
        continue;
      }

      const distance = segmentDistanceMeters(current, other);
      if (distance > 45) {
        continue;
      }

      const length = Math.min(current.lengthMeters, other.lengthMeters);
      score += length * (1 - distance / 45) * directionSimilarity;
    }
  }

  return Math.round(score);
}

function calculateStraightStats(segments: ProjectedSegment[]) {
  let longestRun = 0;
  let currentRun = 0;
  let turnCount = 0;
  let previous: ProjectedSegment | null = null;

  for (const segment of segments) {
    if (!previous) {
      currentRun = segment.lengthMeters;
      previous = segment;
      continue;
    }

    const similarity = previous.unitX * segment.unitX + previous.unitY * segment.unitY;
    const angleDegrees = Math.acos(Math.max(-1, Math.min(1, similarity))) * 180 / Math.PI;

    if (angleDegrees <= 22) {
      currentRun += segment.lengthMeters;
    } else {
      if (angleDegrees >= 45) {
        turnCount += 1;
      }

      longestRun = Math.max(longestRun, currentRun);
      currentRun = segment.lengthMeters;
    }

    previous = segment;
  }

  longestRun = Math.max(longestRun, currentRun);

  return {
    longStraightMeters: Math.max(0, longestRun - 300),
    veryLongStraightMeters: Math.max(0, longestRun - 500),
    turnCount
  };
}

function calculateBounds(segments: ProjectedSegment[]) {
  if (segments.length === 0) {
    return { spreadRatio: 0 };
  }

  const xs = segments.flatMap((segment) => [segment.ax, segment.bx]);
  const ys = segments.flatMap((segment) => [segment.ay, segment.by]);
  const width = Math.max(...xs) - Math.min(...xs);
  const height = Math.max(...ys) - Math.min(...ys);
  const perimeterApprox = Math.max(1, segments.reduce((sum, segment) => sum + segment.lengthMeters, 0));
  const spreadRatio = Math.min(1, (width + height) * 2 / perimeterApprox);

  return { spreadRatio };
}

type ProjectedSegment = {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  midDistanceFromStart: number;
  midDistanceToEnd: number;
  lengthMeters: number;
  unitX: number;
  unitY: number;
};

function buildSegments(polyline: Location[]): ProjectedSegment[] {
  if (polyline.length < 2) {
    return [];
  }

  const origin = polyline[0];
  const projected = polyline.map((point) => projectMeters(origin, point));
  const cumulative = [0];

  for (let i = 1; i < projected.length; i += 1) {
    cumulative[i] = cumulative[i - 1] + pointDistance(projected[i - 1], projected[i]);
  }

  const total = cumulative.at(-1) || 0;
  const segments: ProjectedSegment[] = [];

  for (let i = 0; i < projected.length - 1; i += 1) {
    const a = projected[i];
    const b = projected[i + 1];
    const length = pointDistance(a, b);

    if (length < 5) {
      continue;
    }

    const midDistanceFromStart = cumulative[i] + length / 2;
    segments.push({
      ax: a.x,
      ay: a.y,
      bx: b.x,
      by: b.y,
      midDistanceFromStart,
      midDistanceToEnd: total - midDistanceFromStart,
      lengthMeters: length,
      unitX: (b.x - a.x) / length,
      unitY: (b.y - a.y) / length
    });
  }

  return segments;
}

function isNearRouteEnd(segment: ProjectedSegment) {
  return segment.midDistanceFromStart < 200 || segment.midDistanceToEnd < 200;
}

function projectMeters(origin: Location, point: Location) {
  const metersPerDegreeLat = 111320;
  const metersPerDegreeLng = Math.cos(origin.lat * Math.PI / 180) * metersPerDegreeLat;

  return {
    x: (point.lng - origin.lng) * metersPerDegreeLng,
    y: (point.lat - origin.lat) * metersPerDegreeLat
  };
}

function segmentDistanceMeters(a: ProjectedSegment, b: ProjectedSegment) {
  return Math.min(
    pointToSegmentDistance({ x: a.ax, y: a.ay }, b),
    pointToSegmentDistance({ x: a.bx, y: a.by }, b),
    pointToSegmentDistance({ x: b.ax, y: b.ay }, a),
    pointToSegmentDistance({ x: b.bx, y: b.by }, a)
  );
}

function pointToSegmentDistance(point: { x: number; y: number }, segment: ProjectedSegment) {
  const dx = segment.bx - segment.ax;
  const dy = segment.by - segment.ay;
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared === 0) {
    return Math.hypot(point.x - segment.ax, point.y - segment.ay);
  }

  const t = Math.max(0, Math.min(1, ((point.x - segment.ax) * dx + (point.y - segment.ay) * dy) / lengthSquared));
  return Math.hypot(point.x - (segment.ax + t * dx), point.y - (segment.ay + t * dy));
}

function pointDistance(a: { x: number; y: number }, b: { x: number; y: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function logRouteProgress(event: string, data: Record<string, unknown>) {
  console.log(`[route:${event}] ${JSON.stringify(data)}`);
}
