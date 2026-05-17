import type { AmapClient, WalkingRoute } from '../clients/amapClient.js';
import { getDistanceRange } from './distanceRange.js';
import { AppError } from '../utils/errors.js';
import { destinationPoint, type Location } from '../utils/geo.js';

export type RouteMode = 'loop' | 'point_to_point';
export type RouteShape = 'simple' | 'balanced' | 'explore';

export type RouteRequest = {
  origin: Location;
  targetDistanceKm: number;
  mode: RouteMode;
  debug: boolean;
  preferences: {
    avoidMainRoads: boolean;
    preferGreen: boolean;
    randomness: number;
    routeShape: RouteShape;
  };
  relaxed: boolean;
};

type RouteLabel = 'recommended';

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

type RouteDebugStatus = 'accepted' | 'near_miss' | 'out_of_range' | 'edge_mismatch';

type RouteDebugAttempt = {
  attempt: number;
  status: RouteDebugStatus;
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

export type GenerateRoutesResponse = {
  routes: GeneratedRoute[];
  meta: {
    targetDistanceKm: number;
    distanceRangeMeters: [number, number];
    attempts: number;
    relaxed: boolean;
    debugAttempts?: RouteDebugAttempt[];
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

  if (!Number.isFinite(targetDistanceKm) || targetDistanceKm < 1 || targetDistanceKm > 25) {
    throw new AppError('VALIDATION_ERROR', 'targetDistanceKm must be between 1 and 25.', 400);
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
    debug: Boolean(body.debug),
    preferences: {
      avoidMainRoads: Boolean(preferences.avoidMainRoads),
      preferGreen: Boolean(preferences.preferGreen),
      randomness,
      routeShape: parseRouteShape((preferences as { routeShape?: unknown }).routeShape, randomness)
    },
    relaxed: Boolean(body.relaxed)
  };
}

export async function generateRoutes(request: RouteRequest, amapClient: AmapClient): Promise<GenerateRoutesResponse> {
  const range = getDistanceRange(request.targetDistanceKm, request.relaxed);
  const candidates: Array<{
    route: WalkingRoute;
    quality: RouteQuality;
    distanceScore: number;
    attempt: number;
    edgeFitMaxMeters: number;
    cleanedSpurMeters: number;
  }> = [];
  const fallbackCandidates: Array<{
    route: WalkingRoute;
    quality: RouteQuality;
    distanceScore: number;
    attempt: number;
    edgeFitMaxMeters: number;
    cleanedSpurMeters: number;
  }> = [];
  const nearMissCandidates: Array<{
    route: WalkingRoute;
    quality: RouteQuality;
    distanceScore: number;
    attempt: number;
    edgeFitMaxMeters: number;
    cleanedSpurMeters: number;
  }> = [];
  const maxFrames = getMaxFrames(request.targetDistanceKm, request.preferences.routeShape);
  const fallbackRange = getFallbackDistanceRange(request.targetDistanceKm);
  const stats = {
    outOfRange: 0,
    edgeMismatch: 0,
    shortSpur: 0,
    backtrack: 0,
    primaryAccepted: 0,
    fallbackAccepted: 0,
    nearMissAccepted: 0
  };
  const debugAttempts: RouteDebugAttempt[] = [];
  let attempts = 0;
  const startedAt = Date.now();

  logRouteProgress('start', {
    origin: request.origin,
    targetDistanceKm: request.targetDistanceKm,
    distanceRangeMeters: [range.minMeters, range.maxMeters],
    relaxed: request.relaxed,
    preferences: request.preferences
  });

  for (let i = 0; i < maxFrames; i += 1) {
    attempts += 1;
    const frame = createLoopWaypoints(request, attempts);
    const waypoints = frame.waypoints;
    const framePolyline = [request.origin, ...waypoints, request.origin];
    logRouteProgress('frame:request', {
      attempt: attempts,
      waypointCount: waypoints.length,
      plannedWidthMeters: Math.round(frame.widthMeters),
      plannedHeightMeters: Math.round(frame.heightMeters),
      plannedPerimeterMeters: Math.round(frame.plannedPerimeterMeters),
      accessMeters: Math.round(frame.accessMeters),
      angle: Math.round(frame.angle),
      mode: request.preferences.routeShape
    });

    const stitched = await stitchWalkingRoute(request.origin, waypoints, amapClient);
    const walking = stitched.route;
    const distanceScore = Math.abs(walking.distanceMeters - request.targetDistanceKm * 1000);
    const inRange = walking.distanceMeters >= range.minMeters && walking.distanceMeters <= range.maxMeters;
    const inFallbackRange = walking.distanceMeters >= fallbackRange.minMeters && walking.distanceMeters <= fallbackRange.maxMeters;
    const edgeFitOk = stitched.edgeFitMaxMeters <= getMaxEdgeDeviationMeters(request.targetDistanceKm);

    logRouteProgress('frame:response', {
      attempt: attempts,
      distanceMeters: Math.round(walking.distanceMeters),
      durationMinutes: walking.durationMinutes,
      inRange,
      edgeFitMaxMeters: Math.round(stitched.edgeFitMaxMeters),
      edgeFitOk,
      cleanedSpurMeters: Math.round(stitched.cleanedSpurMeters),
      distanceScore: Math.round(distanceScore)
    });

    if (!edgeFitOk) {
      stats.edgeMismatch += 1;
      pushDebugAttempt(debugAttempts, request.debug, {
        attempt: attempts,
        status: 'edge_mismatch',
        reason: 'edge_mismatch',
        route: walking,
        frame,
        framePolyline,
        edgeFitMaxMeters: stitched.edgeFitMaxMeters,
        cleanedSpurMeters: stitched.cleanedSpurMeters
      });
      continue;
    }

    if (!inFallbackRange) {
      stats.outOfRange += 1;
      pushDebugAttempt(debugAttempts, request.debug, {
        attempt: attempts,
        status: 'out_of_range',
        reason: 'out_of_range',
        route: walking,
        frame,
        framePolyline,
        edgeFitMaxMeters: stitched.edgeFitMaxMeters,
        cleanedSpurMeters: stitched.cleanedSpurMeters
      });
      continue;
    }

    const quality = calculateRouteQuality(walking.polyline);
    const score = scoreCandidate({ quality, distanceScore, edgeFitMaxMeters: stitched.edgeFitMaxMeters });
    logRouteProgress('frame:quality', {
      attempt: attempts,
      quality,
      score: Math.round(score)
    });

    if (quality.shortSpurMeters <= 10 && quality.backtrackMeters < 480) {
      const candidate = {
        route: walking,
        quality,
        distanceScore,
        attempt: attempts,
        edgeFitMaxMeters: stitched.edgeFitMaxMeters,
        cleanedSpurMeters: stitched.cleanedSpurMeters
      };

      if (inRange) {
        candidates.push(candidate);
        stats.primaryAccepted += 1;
      } else {
        fallbackCandidates.push(candidate);
        stats.fallbackAccepted += 1;
      }
      pushDebugAttempt(debugAttempts, request.debug, {
        attempt: attempts,
        status: 'accepted',
        reason: inRange ? 'accepted' : 'fallback_accepted',
        route: walking,
        frame,
        framePolyline,
        edgeFitMaxMeters: stitched.edgeFitMaxMeters,
        cleanedSpurMeters: stitched.cleanedSpurMeters,
        score
      });

      if (candidates.length >= 2 || (candidates.length >= 1 && attempts >= Math.ceil(maxFrames / 2))) {
        logRouteProgress('early-stop', {
          attempts,
          reason: candidates.length >= 2 ? 'two_clean_candidates' : 'one_clean_candidate_after_extended_search',
          candidates: candidates.length
        });
        break;
      }
    } else {
      nearMissCandidates.push({
        route: walking,
        quality,
        distanceScore,
        attempt: attempts,
        edgeFitMaxMeters: stitched.edgeFitMaxMeters,
        cleanedSpurMeters: stitched.cleanedSpurMeters
      });
      stats.nearMissAccepted += 1;

      if (quality.shortSpurCount > 0 || quality.shortSpurMeters > 0) {
        stats.shortSpur += 1;
      } else {
        stats.backtrack += 1;
      }

      logRouteProgress('frame:discarded', {
        attempt: attempts,
        reason: quality.shortSpurCount > 0 || quality.shortSpurMeters > 0 ? 'short_spur_too_much' : 'backtrack_too_long',
        backtrackMeters: quality.backtrackMeters,
        shortSpurMeters: quality.shortSpurMeters,
        shortSpurCount: quality.shortSpurCount
      });
      pushDebugAttempt(debugAttempts, request.debug, {
        attempt: attempts,
        status: 'near_miss',
        reason: quality.shortSpurCount > 0 || quality.shortSpurMeters > 0 ? 'short_spur_too_much' : 'backtrack_too_long',
        route: walking,
        frame,
        framePolyline,
        edgeFitMaxMeters: stitched.edgeFitMaxMeters,
        cleanedSpurMeters: stitched.cleanedSpurMeters,
        score
      });
    }
  }

  const usedFallback = candidates.length === 0 && fallbackCandidates.length > 0;
  const usedNearMiss = candidates.length === 0 && fallbackCandidates.length === 0 && nearMissCandidates.length > 0;
  const selectedCandidates = (
    usedNearMiss
      ? nearMissCandidates
      : usedFallback
        ? fallbackCandidates
        : candidates
  )
    .sort((a, b) => scoreCandidate(a) - scoreCandidate(b))
    .slice(0, 2);

  const routes = selectedCandidates
    .map((candidate, index) => toGeneratedRoute(
      candidate.route,
      candidate.attempt,
      index + 1,
      buildRouteWarnings(candidate.quality, usedFallback, usedNearMiss)
    ));
  const selectedAttempts = new Set(selectedCandidates.map((candidate) => candidate.attempt));
  for (const debugAttempt of debugAttempts) {
    debugAttempt.selected = selectedAttempts.has(debugAttempt.attempt);
  }

  if (routes.length === 0) {
    logRouteProgress('failed', {
      attempts,
      durationMs: Date.now() - startedAt,
      reason: 'no_qualified_frame_routes',
      stats
    });
    throw new AppError('NO_ROUTE_FOUND', 'No walking route found within the target distance range.', 404);
  }

  logRouteProgress('done', {
    attempts,
    durationMs: Date.now() - startedAt,
    usedFallback,
    usedNearMiss,
    stats,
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
      relaxed: request.relaxed,
      ...(request.debug ? { debugAttempts } : {})
    }
  };
}

function getFallbackDistanceRange(targetDistanceKm: number) {
  const targetMeters = targetDistanceKm * 1000;
  const maxRatio = targetDistanceKm > 12
    ? 0.16
    : targetDistanceKm > 5
      ? 0.22
      : 0.25;

  return {
    minMeters: Math.round(targetMeters * 0.95),
    maxMeters: Math.round(targetMeters * (1 + maxRatio))
  };
}

function parseRouteShape(input: unknown, randomness: number): RouteShape {
  if (input === 'simple' || input === 'balanced' || input === 'explore') {
    return input;
  }

  if (randomness < 0.35) {
    return 'simple';
  }

  if (randomness > 0.75) {
    return 'explore';
  }

  return 'balanced';
}

function getMaxFrames(targetDistanceKm: number, routeShape: RouteShape) {
  const base = targetDistanceKm > 12
    ? 30
    : targetDistanceKm > 5
      ? 45
      : 60;

  if (routeShape === 'simple') {
    return Math.max(20, Math.round(base * 0.75));
  }

  if (routeShape === 'explore') {
    return Math.round(base * 1.1);
  }

  return base;
}

function pushDebugAttempt(
  debugAttempts: RouteDebugAttempt[],
  enabled: boolean,
  input: {
    attempt: number;
    status: RouteDebugStatus;
    reason: string;
    route: WalkingRoute;
    frame: ReturnType<typeof createLoopWaypoints>;
    framePolyline: Location[];
    edgeFitMaxMeters: number;
    cleanedSpurMeters: number;
    score?: number;
  }
) {
  if (!enabled) {
    return;
  }

  debugAttempts.push({
    attempt: input.attempt,
    status: input.status,
    reason: input.reason,
    distanceMeters: Math.round(input.route.distanceMeters),
    durationMinutes: input.route.durationMinutes,
    plannedWidthMeters: Math.round(input.frame.widthMeters),
    plannedHeightMeters: Math.round(input.frame.heightMeters),
    plannedPerimeterMeters: Math.round(input.frame.plannedPerimeterMeters),
    accessMeters: Math.round(input.frame.accessMeters),
    angle: Math.round(input.frame.angle),
    edgeFitMaxMeters: Math.round(input.edgeFitMaxMeters),
    cleanedSpurMeters: Math.round(input.cleanedSpurMeters),
    score: input.score === undefined ? undefined : Math.round(input.score),
    selected: false,
    framePolyline: input.framePolyline,
    routePolyline: simplifyDebugPolyline(input.route.polyline, 90)
  });
}

function simplifyDebugPolyline(polyline: Location[], maxPoints: number) {
  if (polyline.length <= maxPoints) {
    return polyline;
  }

  const result: Location[] = [polyline[0]];
  const step = (polyline.length - 2) / Math.max(1, maxPoints - 2);

  for (let i = 1; i < maxPoints - 1; i += 1) {
    result.push(polyline[Math.round(i * step)]);
  }

  result.push(polyline[polyline.length - 1]);
  return result;
}

function createLoopWaypoints(request: RouteRequest, seed: number) {
  const targetMeters = request.targetDistanceKm * 1000;
  const randomness = request.preferences.randomness;
  const angle = frameAngle(seed, randomness);
  const frame = createFrameCandidate(targetMeters, seed, randomness, request.preferences.routeShape);
  const firstCorner = destinationPoint(
    destinationPoint(request.origin, frame.accessForwardMeters, angle),
    frame.accessSideMeters,
    angle + frame.sideSign * 90
  );
  const secondCorner = destinationPoint(firstCorner, frame.widthMeters, angle + frame.sideSign * 90);
  const thirdCorner = destinationPoint(secondCorner, frame.heightMeters, angle);
  const fourthCorner = destinationPoint(thirdCorner, frame.widthMeters, angle - frame.sideSign * 90);
  const clockwise = seed % 2 === 0;
  const waypoints = clockwise
    ? [firstCorner, secondCorner, thirdCorner, fourthCorner]
    : [firstCorner, fourthCorner, thirdCorner, secondCorner];

  return {
    waypoints,
    widthMeters: frame.widthMeters,
    heightMeters: frame.heightMeters,
    plannedPerimeterMeters: frame.plannedPerimeterMeters,
    accessMeters: Math.hypot(frame.accessForwardMeters, frame.accessSideMeters),
    angle
  };
}

function createFrameCandidate(targetMeters: number, seed: number, randomness: number, routeShape: RouteShape) {
  const distanceKm = targetMeters / 1000;
  const perimeterScales = getPerimeterScales(distanceKm, routeShape);
  const plannedPerimeterMeters = targetMeters * perimeterScales[(seed - 1) % perimeterScales.length];
  const halfPerimeter = plannedPerimeterMeters / 2;
  const widthRatioBase = routeShape === 'simple' ? 0.42 : routeShape === 'explore' ? 0.32 : 0.36;
  const widthRatioSpread = routeShape === 'simple' ? 0.14 : routeShape === 'explore' ? 0.3 : 0.24;
  const widthRatio = widthRatioBase + pseudoRandom(seed + 23) * widthRatioSpread;
  const jitter = 1 + (pseudoRandom(seed + 21) - 0.5) * (routeShape === 'explore' ? 0.22 : 0.12);
  const minEdgeMeters = getMinFrameEdgeMeters(distanceKm);
  const widthMeters = Math.max(minEdgeMeters, Math.min(halfPerimeter - minEdgeMeters, halfPerimeter * widthRatio * jitter));
  const heightMeters = Math.max(minEdgeMeters, halfPerimeter - widthMeters);
  const accessBase = distanceKm > 12 ? 140 : distanceKm > 5 ? 80 : 35;
  const accessSpan = distanceKm > 12 ? 260 : distanceKm > 5 ? 170 : 95;
  const accessForwardMeters = accessBase + pseudoRandom(seed + 41) * accessSpan;
  const accessSideMeters = accessBase * 0.85 + pseudoRandom(seed + 43) * accessSpan * 0.9;

  return {
    widthMeters,
    heightMeters,
    plannedPerimeterMeters,
    accessForwardMeters,
    accessSideMeters,
    sideSign: seed % 3 === 0 ? -1 : 1
  };
}

function getPerimeterScales(distanceKm: number, routeShape: string) {
  if (distanceKm > 12) {
    return routeShape === 'simple'
      ? [0.64, 0.7, 0.76, 0.82, 0.9]
      : [0.56, 0.62, 0.68, 0.74, 0.8, 0.88, 0.96];
  }

  if (distanceKm > 5) {
    return routeShape === 'simple'
      ? [0.58, 0.64, 0.7, 0.78, 0.86]
      : [0.5, 0.56, 0.62, 0.68, 0.74, 0.82, 0.9, 1];
  }

  if (routeShape === 'simple') {
    return [0.5, 0.58, 0.66, 0.74, 0.84];
  }

  if (routeShape === 'explore') {
    return [0.42, 0.46, 0.5, 0.54, 0.58, 0.62, 0.66, 0.7, 0.74, 0.78, 0.84, 0.9, 0.98, 1.08, 1.18];
  }

  return [0.42, 0.46, 0.5, 0.54, 0.58, 0.62, 0.66, 0.7, 0.74, 0.78, 0.84, 0.9, 0.98, 1.08, 1.18];
}

function getMinFrameEdgeMeters(distanceKm: number) {
  if (distanceKm > 12) {
    return 900;
  }

  if (distanceKm > 5) {
    return 420;
  }

  return 180;
}

function frameAngle(seed: number, randomness: number) {
  const cardinal = [0, 90, 180, 270];
  const base = cardinal[seed % cardinal.length];
  const rotation = (pseudoRandom(seed + 31) - 0.5) * 40 * Math.max(0.35, randomness);
  return base + rotation;
}

function scoreCandidate(candidate: { quality: RouteQuality; distanceScore: number; edgeFitMaxMeters: number }) {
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
  const shortSpurPenalty = quality.shortSpurMeters * 32 + quality.shortSpurCount * 450;
  const edgePenalty = candidate.edgeFitMaxMeters * 6;

  return candidate.distanceScore * 0.35
    + backtrackPenalty
    + shortSpurPenalty
    + turnPenalty
    + tinySegmentPenalty
    + compactPenalty
    + edgePenalty
    - straightReward;
}

async function stitchWalkingRoute(origin: Location, waypoints: Location[], amapClient: AmapClient): Promise<{
  route: WalkingRoute;
  edgeFitMaxMeters: number;
  cleanedSpurMeters: number;
}> {
  const points = [origin, ...waypoints, origin];
  const route: WalkingRoute = {
    distanceMeters: 0,
    durationMinutes: 0,
    polyline: []
  };
  let edgeFitMaxMeters = 0;

  for (let i = 0; i < points.length - 1; i += 1) {
    const segment = await amapClient.walkingRoute(points[i], points[i + 1]);
    route.distanceMeters += segment.distanceMeters;
    route.durationMinutes += segment.durationMinutes;
    route.polyline.push(...dedupeJoin(route.polyline, segment.polyline));
    edgeFitMaxMeters = Math.max(edgeFitMaxMeters, calculateEdgeDeviation(points[i], points[i + 1], segment.polyline));
  }

  const cleaned = cleanShortSpurs(route.polyline);
  if (cleaned.removedMeters > 0) {
    const remainingRatio = Math.max(0.1, (route.distanceMeters - cleaned.removedMeters) / Math.max(1, route.distanceMeters));
    route.distanceMeters = Math.max(1, route.distanceMeters - cleaned.removedMeters);
    route.durationMinutes = Math.max(1, Math.round(route.durationMinutes * remainingRatio));
    route.polyline = cleaned.polyline;
  }

  return { route, edgeFitMaxMeters, cleanedSpurMeters: cleaned.removedMeters };
}

function toGeneratedRoute(route: WalkingRoute, attempt: number, index: number, warnings: string[] = []): GeneratedRoute {
  const distanceKm = route.distanceMeters / 1000;

  return {
    id: `route_${attempt}_recommended_${index}`,
    label: 'recommended',
    labelText: `推荐路线 ${index}`,
    distanceMeters: Math.round(route.distanceMeters),
    durationMinutes: Math.max(1, Math.round(route.durationMinutes)),
    polyline: route.polyline,
    summary: `约 ${distanceKm.toFixed(1)}km · ${Math.max(1, Math.round(route.durationMinutes))}分钟`,
    warnings
  };
}

function dedupeJoin(existing: Location[], next: Location[]) {
  const first = next[0];
  const last = existing.at(-1);

  if (first && last && first.lng === last.lng && first.lat === last.lat) {
    return next.slice(1);
  }

  return next;
}

function cleanShortSpurs(polyline: Location[]) {
  let current = polyline;
  let removedMeters = 0;

  for (let pass = 0; pass < 20; pass += 1) {
    const cleaned = removeOneSpurPass(current);

    if (cleaned.removedMeters === 0) {
      const hairpinCleaned = removeOneAdjacentHairpinPass(current);
      current = hairpinCleaned.polyline;
      removedMeters += hairpinCleaned.removedMeters;

      if (hairpinCleaned.removedMeters === 0) {
        const bypassCleaned = removeOneShortBypassPass(current);
        current = bypassCleaned.polyline;
        removedMeters += bypassCleaned.removedMeters;

        if (bypassCleaned.removedMeters === 0) {
          break;
        }
      }

      continue;
    }

    current = cleaned.polyline;
    removedMeters += cleaned.removedMeters;
  }

  return {
    polyline: current,
    removedMeters: Math.round(removedMeters)
  };
}

function removeOneSpurPass(polyline: Location[]) {
  if (polyline.length < 4) {
    return { polyline, removedMeters: 0 };
  }

  const origin = polyline[0];
  const points = polyline.map((point) => projectMeters(origin, point));
  const cumulative = [0];

  for (let i = 1; i < points.length; i += 1) {
    cumulative[i] = cumulative[i - 1] + pointDistance(points[i - 1], points[i]);
  }

  const total = cumulative.at(-1) || 0;

  for (let i = 0; i < points.length - 2; i += 1) {
    if (cumulative[i] < 80 || total - cumulative[i] < 80) {
      continue;
    }

    for (let j = i + 2; j < points.length; j += 1) {
      const traveled = cumulative[j] - cumulative[i];

      if (traveled > 420) {
        break;
      }

      if (traveled < 18 || total - cumulative[j] < 80) {
        continue;
      }

      const directDistance = pointDistance(points[i], points[j]);
      const detourRatio = directDistance / traveled;
      const returnedClose = directDistance <= 45;
      const nearlyCanceled = directDistance <= 85 && detourRatio <= 0.42;

      if (!returnedClose && !nearlyCanceled) {
        continue;
      }

      return {
        polyline: [
          ...polyline.slice(0, i + 1),
          ...polyline.slice(j)
        ],
        removedMeters: Math.max(0, traveled - directDistance)
      };
    }
  }

  return { polyline, removedMeters: 0 };
}

function removeOneShortBypassPass(polyline: Location[]) {
  if (polyline.length < 5) {
    return { polyline, removedMeters: 0 };
  }

  const origin = polyline[0];
  const points = polyline.map((point) => projectMeters(origin, point));
  const cumulative = [0];

  for (let i = 1; i < points.length; i += 1) {
    cumulative[i] = cumulative[i - 1] + pointDistance(points[i - 1], points[i]);
  }

  const total = cumulative.at(-1) || 0;

  for (let i = 0; i < points.length - 3; i += 1) {
    if (cumulative[i] < 80 || total - cumulative[i] < 80) {
      continue;
    }

    for (let j = i + 3; j < points.length; j += 1) {
      const traveled = cumulative[j] - cumulative[i];

      if (traveled > 300) {
        break;
      }

      if (total - cumulative[j] < 80) {
        continue;
      }

      const directDistance = pointDistance(points[i], points[j]);
      const savedMeters = traveled - directDistance;
      const shortcutRatio = directDistance / traveled;

      if (savedMeters < 35 || directDistance > 150 || shortcutRatio > 0.62) {
        continue;
      }

      return {
        polyline: [
          ...polyline.slice(0, i + 1),
          polyline[j],
          ...polyline.slice(j + 1)
        ],
        removedMeters: savedMeters
      };
    }
  }

  return { polyline, removedMeters: 0 };
}

function removeOneAdjacentHairpinPass(polyline: Location[]) {
  if (polyline.length < 4) {
    return { polyline, removedMeters: 0 };
  }

  const origin = polyline[0];
  const points = polyline.map((point) => projectMeters(origin, point));
  const cumulative = [0];

  for (let i = 1; i < points.length; i += 1) {
    cumulative[i] = cumulative[i - 1] + pointDistance(points[i - 1], points[i]);
  }

  const total = cumulative.at(-1) || 0;

  for (let i = 1; i < points.length - 1; i += 1) {
    if (cumulative[i - 1] < 80 || total - cumulative[i + 1] < 80) {
      continue;
    }

    const before = {
      x: points[i].x - points[i - 1].x,
      y: points[i].y - points[i - 1].y
    };
    const after = {
      x: points[i + 1].x - points[i].x,
      y: points[i + 1].y - points[i].y
    };
    const beforeLength = Math.hypot(before.x, before.y);
    const afterLength = Math.hypot(after.x, after.y);
    const traveled = beforeLength + afterLength;

    if (beforeLength < 8 || afterLength < 8 || traveled > 180) {
      continue;
    }

    const reverseSimilarity = -((before.x / beforeLength) * (after.x / afterLength)
      + (before.y / beforeLength) * (after.y / afterLength));
    const directDistance = pointDistance(points[i - 1], points[i + 1]);

    if (reverseSimilarity < 0.68 || directDistance > Math.max(35, traveled * 0.48)) {
      continue;
    }

    return {
      polyline: [
        ...polyline.slice(0, i),
        ...polyline.slice(i + 1)
      ],
      removedMeters: Math.max(0, traveled - directDistance)
    };
  }

  return { polyline, removedMeters: 0 };
}

function pseudoRandom(seed: number) {
  const value = Math.sin(seed * 9301 + 49297) * 233280;
  return value - Math.floor(value);
}

function getMaxEdgeDeviationMeters(targetDistanceKm: number) {
  return Math.max(180, targetDistanceKm * 1000 * 0.16);
}

function calculateEdgeDeviation(start: Location, end: Location, polyline: Location[]) {
  if (polyline.length === 0) {
    return Number.POSITIVE_INFINITY;
  }

  const projectedStart = projectMeters(start, start);
  const projectedEnd = projectMeters(start, end);
  const plannedSegment = {
    ax: projectedStart.x,
    ay: projectedStart.y,
    bx: projectedEnd.x,
    by: projectedEnd.y
  };

  return polyline.reduce((maxDistance, point) => {
    const projectedPoint = projectMeters(start, point);
    return Math.max(maxDistance, pointToBasicSegmentDistance(projectedPoint, plannedSegment));
  }, 0);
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
  shortSpurMeters: number;
  shortSpurCount: number;
  longStraightMeters: number;
  veryLongStraightMeters: number;
  turnCount: number;
  shortSegmentCount: number;
  spreadRatio: number;
};

function calculateRouteQuality(polyline: Location[]): RouteQuality {
  const segments = buildSegments(polyline);
  const backtrackMeters = calculateBacktrackMeters(segments);
  const shortSpurs = calculateShortSpurs(polyline);
  const straight = calculateStraightStats(segments);
  const bounds = calculateBounds(segments);

  return {
    backtrackMeters,
    shortSpurMeters: shortSpurs.shortSpurMeters,
    shortSpurCount: shortSpurs.shortSpurCount,
    longStraightMeters: straight.longStraightMeters,
    veryLongStraightMeters: straight.veryLongStraightMeters,
    turnCount: straight.turnCount,
    shortSegmentCount: segments.filter((segment) => segment.lengthMeters < 25).length,
    spreadRatio: bounds.spreadRatio
  };
}

function buildRouteWarnings(quality: RouteQuality, usedFallback = false, usedNearMiss = false) {
  const warnings: string[] = [];

  if (usedFallback) {
    warnings.push('路线距离略偏离目标');
  }

  if (usedNearMiss) {
    warnings.push('未找到完美路线，已返回最接近候选');
  }

  if (quality.backtrackMeters >= 200) {
    warnings.push('路线包含少量折返路段');
  }

  if (quality.shortSpurMeters >= 60 || quality.shortSpurCount > 0) {
    warnings.push('路线包含少量短折返');
  }

  return warnings;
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

      const reverseSimilarity = -(current.unitX * other.unitX + current.unitY * other.unitY);
      if (reverseSimilarity < 0.72) {
        continue;
      }

      const distance = segmentDistanceMeters(current, other);
      if (distance > 35) {
        continue;
      }

      const length = Math.min(current.lengthMeters, other.lengthMeters);
      score += length * (1 - distance / 35) * reverseSimilarity;
    }
  }

  return Math.round(score);
}

function calculateShortSpurs(polyline: Location[]) {
  if (polyline.length < 3) {
    return {
      shortSpurMeters: 0,
      shortSpurCount: 0
    };
  }

  const origin = polyline[0];
  const points = polyline.map((point) => projectMeters(origin, point));
  const cumulative = [0];

  for (let i = 1; i < points.length; i += 1) {
    cumulative[i] = cumulative[i - 1] + pointDistance(points[i - 1], points[i]);
  }

  const total = cumulative.at(-1) || 0;
  let shortSpurMeters = 0;
  let shortSpurCount = 0;
  let skipUntil = -1;

  for (let i = 0; i < points.length - 2; i += 1) {
    if (i <= skipUntil || cumulative[i] < 80 || total - cumulative[i] < 80) {
      continue;
    }

    for (let j = i + 2; j < points.length; j += 1) {
      const traveled = cumulative[j] - cumulative[i];

      if (traveled > 170) {
        break;
      }

      if (traveled < 24 || total - cumulative[j] < 80) {
        continue;
      }

      const directDistance = pointDistance(points[i], points[j]);
      const detourRatio = directDistance / traveled;
      const returnedClose = directDistance <= 24;
      const nearlyCanceled = directDistance <= 42 && detourRatio <= 0.28;

      if (!returnedClose && !nearlyCanceled) {
        continue;
      }

      shortSpurMeters += Math.round(traveled - directDistance);
      shortSpurCount += 1;
      skipUntil = j;
      break;
    }
  }

  shortSpurMeters += Math.round(calculateAdjacentHairpinMeters(points, cumulative, total));

  return {
    shortSpurMeters,
    shortSpurCount
  };
}

function calculateAdjacentHairpinMeters(points: Array<{ x: number; y: number }>, cumulative: number[], total: number) {
  let score = 0;

  for (let i = 1; i < points.length - 1; i += 1) {
    if (cumulative[i - 1] < 80 || total - cumulative[i + 1] < 80) {
      continue;
    }

    const before = {
      x: points[i].x - points[i - 1].x,
      y: points[i].y - points[i - 1].y
    };
    const after = {
      x: points[i + 1].x - points[i].x,
      y: points[i + 1].y - points[i].y
    };
    const beforeLength = Math.hypot(before.x, before.y);
    const afterLength = Math.hypot(after.x, after.y);

    if (beforeLength < 8 || afterLength < 8 || beforeLength + afterLength > 120) {
      continue;
    }

    const reverseSimilarity = -((before.x / beforeLength) * (after.x / afterLength)
      + (before.y / beforeLength) * (after.y / afterLength));
    const netDistance = pointDistance(points[i - 1], points[i + 1]);

    if (reverseSimilarity >= 0.75 && netDistance <= Math.max(18, (beforeLength + afterLength) * 0.35)) {
      score += beforeLength + afterLength - netDistance;
    }
  }

  return score;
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
  return pointToBasicSegmentDistance(point, segment);
}

function pointToBasicSegmentDistance(
  point: { x: number; y: number },
  segment: { ax: number; ay: number; bx: number; by: number }
) {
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
