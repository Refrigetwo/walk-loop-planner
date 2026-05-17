import type { ApiError, HealthStatus, Location, Preferences, PublicConfig, RouteGenerateResponse } from './types';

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
