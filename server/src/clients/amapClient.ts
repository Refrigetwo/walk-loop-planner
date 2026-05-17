import type { Env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import type { Location } from '../utils/geo.js';

export type WalkingRoute = {
  distanceMeters: number;
  durationMinutes: number;
  polyline: Location[];
};

export type AmapClient = {
  reverseGeocode(location: Location): Promise<string>;
  walkingRoute(origin: Location, destination: Location): Promise<WalkingRoute>;
};

export function createAmapClient(env: Env): AmapClient {
  const throttle = createRequestThrottle(env.amapRequestIntervalMs);

  return {
    async reverseGeocode(location) {
      const url = new URL('https://restapi.amap.com/v3/geocode/regeo');
      url.searchParams.set('key', env.amapWebServiceKey);
      url.searchParams.set('location', formatLocation(location));
      url.searchParams.set('extensions', 'base');

      const data = await requestAmap<{
        regeocode?: {
          formatted_address?: string;
        };
      }>(url, throttle);

      return data.regeocode?.formatted_address || '未知位置';
    },

    async walkingRoute(origin, destination) {
      const url = new URL('https://restapi.amap.com/v3/direction/walking');
      url.searchParams.set('key', env.amapWebServiceKey);
      url.searchParams.set('origin', formatLocation(origin));
      url.searchParams.set('destination', formatLocation(destination));

      const data = await requestAmap<{
        route?: {
          paths?: Array<{
            distance?: string;
            duration?: string;
            steps?: Array<{ polyline?: string }>;
          }>;
        };
      }>(url, throttle);
      const path = data.route?.paths?.[0];

      if (!path) {
        throw new AppError('NO_ROUTE_FOUND', 'No walking path returned by Amap.', 404);
      }

      return {
        distanceMeters: Number(path.distance || 0),
        durationMinutes: Math.max(1, Math.round(Number(path.duration || 0) / 60)),
        polyline: parseStepPolylines(path.steps || [])
      };
    }
  };
}

async function requestAmap<T>(url: URL, throttle: () => Promise<void>): Promise<T> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await throttle();

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) {
        throw new AppError('AMAP_REQUEST_FAILED', `Amap request failed with HTTP ${response.status}.`, 502);
      }

      const data = await response.json() as { status?: string; info?: string; infocode?: string } & T;
      if (data.status !== '1') {
        if (isQpsLimit(data.info, data.infocode) && attempt < 2) {
          await delay(1200 * (attempt + 1));
          continue;
        }

        throw new AppError('AMAP_REQUEST_FAILED', data.info || 'Amap request failed.', 502, {
          infocode: data.infocode
        });
      }

      return data;
    } catch (error) {
      if (error instanceof AppError) {
        throw error;
      }

      throw new AppError('AMAP_REQUEST_FAILED', 'Amap request failed.', 502);
    } finally {
      clearTimeout(timer);
    }
  }

  throw new AppError('AMAP_REQUEST_FAILED', 'Amap request failed.', 502);
}

function isQpsLimit(info?: string, infocode?: string) {
  return info === 'CUQPS_HAS_EXCEEDED_THE_LIMIT'
    || info === 'QPS_HAS_EXCEEDED_THE_LIMIT'
    || infocode === '10021';
}

function createRequestThrottle(intervalMs: number) {
  let nextAvailableAt = 0;
  let queue = Promise.resolve();

  return async () => {
    queue = queue.then(async () => {
      const waitMs = Math.max(0, nextAvailableAt - Date.now());

      if (waitMs > 0) {
        await delay(waitMs);
      }

      nextAvailableAt = Date.now() + intervalMs;
    });

    return queue;
  };
}

function delay(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function formatLocation(location: Location) {
  return `${location.lng},${location.lat}`;
}

function parseStepPolylines(steps: Array<{ polyline?: string }>) {
  const points: Location[] = [];

  for (const step of steps) {
    const segments = step.polyline?.split(';') || [];
    for (const segment of segments) {
      const [lngRaw, latRaw] = segment.split(',');
      const lng = Number(lngRaw);
      const lat = Number(latRaw);

      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        const last = points.at(-1);
        if (!last || last.lng !== lng || last.lat !== lat) {
          points.push({ lng, lat });
        }
      }
    }
  }

  return points;
}
