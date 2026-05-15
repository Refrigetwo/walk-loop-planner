import type { RequestHandler } from 'express';
import type { AmapClient } from '../clients/amapClient.js';
import type { MemoryCache } from '../utils/cache.js';
import { AppError } from '../utils/errors.js';
import { normalizeLocation } from '../utils/geo.js';
import { ok } from '../utils/response.js';

type Dependencies = {
  amapClient: AmapClient;
  reverseGeocodeCache: MemoryCache<ReverseGeocodeResponse>;
};

export type ReverseGeocodeResponse = {
  formattedAddress: string;
  location: {
    lng: number;
    lat: number;
  };
};

export function createMapController(deps: Dependencies): RequestHandler {
  return async (req, res, next) => {
    try {
      const location = parseLocation(req.body?.location);
      const normalized = normalizeLocation(location, 5);
      const cacheKey = `${normalized.lng},${normalized.lat}`;
      const cached = deps.reverseGeocodeCache.get(cacheKey);

      if (cached) {
        res.json(ok(cached));
        return;
      }

      const formattedAddress = await deps.amapClient.reverseGeocode(location);
      const data = { formattedAddress, location };
      deps.reverseGeocodeCache.set(cacheKey, data);
      res.json(ok(data));
    } catch (error) {
      next(error);
    }
  };
}

function parseLocation(input: unknown) {
  if (!input || typeof input !== 'object') {
    throw new AppError('VALIDATION_ERROR', 'location is required.', 400);
  }

  const location = input as { lng?: unknown; lat?: unknown };
  const lng = Number(location.lng);
  const lat = Number(location.lat);

  if (!Number.isFinite(lng) || !Number.isFinite(lat) || lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    throw new AppError('VALIDATION_ERROR', 'location must contain valid lng and lat.', 400);
  }

  return { lng, lat };
}
