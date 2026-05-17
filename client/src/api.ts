import type { ApiError, HealthStatus, Location, PlaceSearchResult, Preferences, PublicConfig, RouteGenerateResponse } from './types';

type ApiResponse<T> = {
  ok: boolean;
  data: T | null;
  error: ApiError | null;
};

export async function getPublicConfig() {
  return post<PublicConfig>('/api/config/public', {});
}

export async function getHealth() {
  return post<HealthStatus>('/api/health', {});
}

export async function reverseGeocode(location: Location) {
  return post<{ formattedAddress: string; location: Location }>('/api/map/reverse-geocode', { location });
}

export async function convertCoordinate(location: Location) {
  return post<{ location: Location }>('/api/map/convert-coordinate', { location });
}

export async function searchPlace(input: { keyword: string; center: Location }) {
  return post<{ places: PlaceSearchResult[] }>('/api/map/search-place', input);
}

export async function generateRoutes(input: {
  origin: Location;
  targetDistanceKm: number;
  preferences: Preferences;
  relaxed: boolean;
  debug: boolean;
}) {
  return post<RouteGenerateResponse>('/api/route/generate', {
    origin: input.origin,
    targetDistanceKm: input.targetDistanceKm,
    mode: 'loop',
    preferences: input.preferences,
    relaxed: input.relaxed,
    debug: input.debug
  });
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });
  const payload = await response.json() as ApiResponse<T>;

  if (!response.ok || !payload.ok || !payload.data) {
    throw payload.error || { code: 'INTERNAL_ERROR', message: '请求失败' };
  }

  return payload.data;
}
