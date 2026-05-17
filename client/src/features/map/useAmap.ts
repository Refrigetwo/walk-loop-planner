import { useEffect, useMemo, useRef, useState } from 'react';
import type { PublicConfig, RouteCandidate, RouteDebugAttempt } from '../../types';
import { loadAmap } from './amapLoader';
import { createRouteRenderer } from './routeRenderer';
import type { AMapInstance } from './mapTypes';

const DEFAULT_CENTER = {
  lng: 121.4737,
  lat: 31.2304
};

export function useAmap(config: PublicConfig | null) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<AMapInstance | null>(null);
  const rendererRef = useRef<ReturnType<typeof createRouteRenderer> | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);

  useEffect(() => {
    if (!config || !containerRef.current || mapRef.current) {
      return;
    }

    let cancelled = false;

    loadAmap({
      key: config.amapJsKey,
      securityCode: config.amapJsSecurityCode
    }).then((amap) => {
      if (cancelled || !containerRef.current) {
        return;
      }

      const map = new amap.Map(containerRef.current, {
        center: [DEFAULT_CENTER.lng, DEFAULT_CENTER.lat],
        zoom: 16,
        resizeEnable: true,
        viewMode: '2D'
      });

      mapRef.current = map;
      rendererRef.current = createRouteRenderer(amap, map);
      setMapReady(true);
    }).catch((error: Error) => {
      setMapError(error.message);
    });

    return () => {
      cancelled = true;
    };
  }, [config]);

  useEffect(() => {
    return () => {
      mapRef.current?.destroy();
      mapRef.current = null;
    };
  }, []);

  const mapApi = useMemo(() => {
    if (!mapRef.current || !rendererRef.current) {
      return null;
    }

    return {
      getCenter() {
        const center = mapRef.current!.getCenter();
        return {
          lng: Number(center.getLng().toFixed(6)),
          lat: Number(center.getLat().toFixed(6))
        };
      },
      renderRoutes(routes: RouteCandidate[], selectedRouteId: string | null) {
        rendererRef.current!.renderRoutes(routes, selectedRouteId);
      },
      renderDebugAttempts(attempts: RouteDebugAttempt[]) {
        rendererRef.current!.renderDebugAttempts(attempts);
      },
      clearDebugAttempts() {
        rendererRef.current!.clearDebugAttempts();
      },
      moveTo(location: { lng: number; lat: number }, zoom = 16) {
        mapRef.current!.setZoomAndCenter(zoom, [location.lng, location.lat]);
      },
      clearRoutes() {
        rendererRef.current!.clearRoutes();
      }
    };
  }, [mapReady]);

  return {
    containerRef,
    mapReady,
    mapError,
    mapApi,
    updateRouteSelection: (selectedRouteId: string | null) => {
      rendererRef.current?.updateSelection(selectedRouteId);
    }
  };
}
