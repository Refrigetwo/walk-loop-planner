import type { Env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import type { Location } from '../utils/geo.js';

export type WalkingRoute = {
  distanceMeters: number;
  durationMinutes: number;
  polyline: Location[];
};

export type ReverseGeocodeDetail = {
  formattedAddress: string;
  city: string;
};

export type PlaceSearchResult = {
  id: string;
  name: string;
  district: string;
  address: string;
  location: Location;
};

export type AmapClient = {
  reverseGeocode(location: Location): Promise<string>;
  reverseGeocodeDetail(location: Location): Promise<ReverseGeocodeDetail>;
  convertGpsToAmap(location: Location): Promise<Location>;
  searchPlaces(keyword: string, city: string): Promise<PlaceSearchResult[]>;
  walkingRoute(origin: Location, destination: Location): Promise<WalkingRoute>;
};

export function createAmapClient(env: Env): AmapClient {
  const throttle = createRequestThrottle(env.amapRequestIntervalMs);

  return {
    async reverseGeocode(location) {
      const detail = await this.reverseGeocodeDetail(location);
      return detail.formattedAddress;
    },

    async reverseGeocodeDetail(location) {
      const url = new URL('https://restapi.amap.com/v3/geocode/regeo');
      url.searchParams.set('key', env.amapWebServiceKey);
      url.searchParams.set('location', formatLocation(location));
      url.searchParams.set('extensions', 'base');

      const data = await requestAmap<{
        regeocode?: {
          formatted_address?: string;
          addressComponent?: {
            province?: string | string[];
            city?: string | string[];
          };
        };
      }>(url, throttle);

      const component = data.regeocode?.addressComponent;

      return {
        formattedAddress: data.regeocode?.formatted_address || '未知位置',
        city: firstString(component?.city) || firstString(component?.province)
      };
    },

    async convertGpsToAmap(location) {
      const url = new URL('https://restapi.amap.com/v3/assistant/coordinate/convert');
      url.searchParams.set('key', env.amapWebServiceKey);
      url.searchParams.set('locations', formatLocation(location));
      url.searchParams.set('coordsys', 'gps');

      const data = await requestAmap<{
        locations?: string;
      }>(url, throttle);
      const converted = parseLocationString(data.locations);

      if (!converted) {
        throw new AppError('AMAP_REQUEST_FAILED', 'Amap coordinate conversion returned no location.', 502);
      }

      return converted;
    },

    async searchPlaces(keyword, city) {
      const url = new URL('https://restapi.amap.com/v3/place/text');
      url.searchParams.set('key', env.amapWebServiceKey);
      url.searchParams.set('keywords', keyword);
      url.searchParams.set('city', city);
      url.searchParams.set('citylimit', city ? 'true' : 'false');
      url.searchParams.set('offset', '8');
      url.searchParams.set('page', '1');
      url.searchParams.set('extensions', 'base');

      const data = await requestAmap<{
        pois?: Array<{
          id?: string;
          name?: string;
          pname?: string;
          cityname?: string | string[];
          adname?: string | string[];
          address?: string | string[];
          location?: string;
        }>;
      }>(url, throttle);

      return (data.pois || [])
        .map((poi) => {
          const location = parseLocationString(poi.location);
          if (!location || !poi.name) {
            return null;
          }

          return {
            id: poi.id || `${poi.name}_${poi.location}`,
            name: poi.name,
            district: formatDistrict(poi.pname, poi.cityname, poi.adname),
            address: firstString(poi.address) || '',
            location
          };
        })
        .filter((poi): poi is PlaceSearchResult => Boolean(poi));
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

function parseLocationString(input?: string) {
  const [lngRaw, latRaw] = (input || '').split(',');
  const lng = Number(lngRaw);
  const lat = Number(latRaw);

  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    return null;
  }

  return { lng, lat };
}

function firstString(input?: string | string[]) {
  if (Array.isArray(input)) {
    return input.find(Boolean) || '';
  }

  return input || '';
}

function formatDistrict(province?: string, city?: string | string[], district?: string | string[]) {
  return [province, firstString(city), firstString(district)]
    .filter((part, index, parts) => Boolean(part) && parts.indexOf(part) === index)
    .join('');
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
