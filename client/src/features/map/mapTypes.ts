import type { Location, RouteCandidate, RouteDebugAttempt } from '../../types';

export type AMapNamespace = {
  Map: new (container: HTMLElement, options: Record<string, unknown>) => AMapInstance;
  Polyline: new (options: Record<string, unknown>) => AMapPolyline;
};

export type AMapInstance = {
  getCenter(): { getLng(): number; getLat(): number };
  setZoomAndCenter(zoom: number, center: [number, number]): void;
  add(overlay: AMapPolyline | AMapPolyline[]): void;
  remove(overlay: AMapPolyline | AMapPolyline[]): void;
  destroy(): void;
};

export type AMapPolyline = {
  setOptions(options: Record<string, unknown>): void;
};

export type RouteOverlay = {
  id: string;
  polyline: AMapPolyline;
};

export type MapApi = {
  getCenter(): Location;
  moveTo(location: Location, zoom?: number): void;
  renderRoutes(routes: RouteCandidate[], selectedRouteId: string | null): void;
  renderDebugAttempts(attempts: RouteDebugAttempt[]): void;
  clearDebugAttempts(): void;
  clearRoutes(): void;
};

declare global {
  interface Window {
    AMap?: AMapNamespace;
    _AMapSecurityConfig?: {
      securityJsCode?: string;
    };
  }
}
