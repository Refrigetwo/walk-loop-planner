import type { RouteCandidate } from '../../types';
import type { AMapInstance, AMapNamespace, RouteOverlay } from './mapTypes';

const ROUTE_COLORS: Record<RouteCandidate['label'], string> = {
  quiet: '#2563eb',
  green: '#059669',
  random: '#f97316'
};

export function createRouteRenderer(amap: AMapNamespace, map: AMapInstance) {
  let overlays: RouteOverlay[] = [];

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

  return {
    renderRoutes,
    updateSelection,
    clearRoutes
  };
}
