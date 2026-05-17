import type { RequestHandler } from 'express';
import type { AmapClient } from '../clients/amapClient.js';
import type { MemoryCache } from '../utils/cache.js';
import { AppError } from '../utils/errors.js';
import { normalizeLocation } from '../utils/geo.js';
import { ok } from '../utils/response.js';

type Dependencies = {
  amapClient: AmapClient;
  reverseGeocodeCache: MemoryCache<ReverseGeocodeResponse>;
  coordinateConvertCache: MemoryCache<ConvertCoordinateResponse>;
  placeSearchCache: MemoryCache<SearchPlaceResponse>;
};

export type ReverseGeocodeResponse = {
  formattedAddress: string;
  location: {
    lng: number;
    lat: number;
  };
};

export type ConvertCoordinateResponse = {
  location: {
    lng: number;
    lat: number;
  };
};

export type SearchPlaceResponse = {
  places: Array<{
    id: string;
    name: string;
    district: string;
    address: string;
    location: {
      lng: number;
      lat: number;
    };
  }>;
};

export function createReverseGeocodeController(deps: Pick<Dependencies, 'amapClient' | 'reverseGeocodeCache'>): RequestHandler {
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

export function createCoordinateConvertController(deps: Pick<Dependencies, 'amapClient' | 'coordinateConvertCache'>): RequestHandler {
  return async (req, res, next) => {
    try {
      const location = parseLocation(req.body?.location);
      const normalized = normalizeLocation(location, 6);
      const cacheKey = `${normalized.lng},${normalized.lat}`;
      const cached = deps.coordinateConvertCache.get(cacheKey);

      if (cached) {
        res.json(ok(cached));
        return;
      }

      const converted = await deps.amapClient.convertGpsToAmap(location);
      const data = { location: converted };
      deps.coordinateConvertCache.set(cacheKey, data);
      res.json(ok(data));
    } catch (error) {
      next(error);
    }
  };
}

export function createSearchPlaceController(deps: Pick<Dependencies, 'amapClient' | 'placeSearchCache'>): RequestHandler {
  return async (req, res, next) => {
    try {
      const keyword = parseKeyword(req.body?.keyword);
      const center = parseLocation(req.body?.center);
      const normalized = normalizeLocation(center, 4);
      const cacheKey = `${keyword}:${normalized.lng},${normalized.lat}`;
      const cached = deps.placeSearchCache.get(cacheKey);

      if (cached) {
        res.json(ok(cached));
        return;
      }

      const city = (await deps.amapClient.reverseGeocodeDetail(center)).city;
      const cityPlaces = city ? await deps.amapClient.searchPlaces(keyword, city) : [];
      const places = cityPlaces.length > 0 ? cityPlaces : await deps.amapClient.searchPlaces(keyword, '');
      const data = { places: places.slice(0, 8) };

      deps.placeSearchCache.set(cacheKey, data);
      res.json(ok(data));
    } catch (error) {
      next(error);
    }
  };
}

export const createMapController = createReverseGeocodeController;

function parseKeyword(input: unknown) {
  const keyword = String(input || '').trim();

  if (keyword.length < 2 || keyword.length > 80) {
    throw new AppError('VALIDATION_ERROR', 'keyword must be between 2 and 80 characters.', 400);
  }

  return keyword;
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
