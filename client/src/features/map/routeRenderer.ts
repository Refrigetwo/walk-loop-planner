import type { RouteCandidate, RouteDebugAttempt } from '../../types';
import type { AMapInstance, AMapNamespace, RouteOverlay } from './mapTypes';

const ROUTE_COLORS: Record<RouteCandidate['label'], string> = {
  recommended: '#2563eb'
};

export function createRouteRenderer(amap: AMapNamespace, map: AMapInstance) {
  let overlays: RouteOverlay[] = [];
  let debugOverlays: RouteOverlay[] = [];

  function renderRoutes(routes: RouteCandidate[], selectedRouteId: string | null) {
    clearRoutes();

    overlays = routes.map((route) => {
      const selected = !selectedRouteId || route.id === selectedRouteId;
      const polyline = new amap.Polyline({
        path: route.polyline.map((point) => [point.lng, point.lat]),
        strokeColor: ROUTE_COLORS[route.label],
        strokeWeight: selected ? 8 : 4,
        strokeOpacity: selected ? 0.95 : 0.28,
        lineJoin: 'round',
        lineCap: 'round',
        zIndex: selected ? 20 : 10
      });

      map.add(polyline);
      return { id: route.id, polyline };
    });
  }

  function updateSelection(selectedRouteId: string | null) {
    for (const overlay of overlays) {
      const selected = !selectedRouteId || overlay.id === selectedRouteId;
      overlay.polyline.setOptions({
        strokeWeight: selected ? 8 : 4,
        strokeOpacity: selected ? 0.95 : 0.28,
        zIndex: selected ? 20 : 10
      });
    }
  }

  function clearRoutes() {
    if (overlays.length > 0) {
      map.remove(overlays.map((overlay) => overlay.polyline));
      overlays = [];
    }
  }

  function renderDebugAttempts(attempts: RouteDebugAttempt[]) {
    clearDebugAttempts();

    const visibleAttempts = attempts.slice(-36);
    const created: RouteOverlay[] = [];

    for (const attempt of visibleAttempts) {
      if (attempt.framePolyline.length > 1) {
        const framePolyline = new amap.Polyline({
          path: attempt.framePolyline.map((point) => [point.lng, point.lat]),
          strokeColor: getDebugColor(attempt),
          strokeWeight: attempt.selected ? 3 : 2,
          strokeOpacity: attempt.selected ? 0.6 : 0.22,
          strokeStyle: 'dashed',
          zIndex: attempt.selected ? 16 : 5
        });
        map.add(framePolyline);
        created.push({ id: `debug_frame_${attempt.attempt}`, polyline: framePolyline });
      }

      if (attempt.routePolyline.length > 1) {
        const routePolyline = new amap.Polyline({
          path: attempt.routePolyline.map((point) => [point.lng, point.lat]),
          strokeColor: getDebugColor(attempt),
          strokeWeight: attempt.selected ? 6 : 3,
          strokeOpacity: attempt.selected ? 0.72 : 0.18,
          lineJoin: 'round',
          lineCap: 'round',
          zIndex: attempt.selected ? 17 : 6
        });
        map.add(routePolyline);
        created.push({ id: `debug_route_${attempt.attempt}`, polyline: routePolyline });
      }
    }

    debugOverlays = created;
  }

  function clearDebugAttempts() {
    if (debugOverlays.length > 0) {
      map.remove(debugOverlays.map((overlay) => overlay.polyline));
      debugOverlays = [];
    }
  }

  return {
    renderRoutes,
    renderDebugAttempts,
    updateSelection,
    clearDebugAttempts,
    clearRoutes
  };
}

function getDebugColor(attempt: RouteDebugAttempt) {
  if (attempt.selected) {
    return '#111827';
  }

  if (attempt.status === 'accepted') {
    return '#15803d';
  }

  if (attempt.status === 'near_miss') {
    return '#f97316';
  }

  if (attempt.status === 'edge_mismatch') {
    return '#7c3aed';
  }

  return '#94a3b8';
}
