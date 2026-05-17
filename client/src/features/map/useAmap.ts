import { useEffect, useMemo, useRef, useState } from 'react';
import type { PublicConfig, RouteCandidate, RouteDebugAttempt } from '../../types';
import { loadAmap } from './amapLoader';
import { createRouteRenderer } from './routeRenderer';
import type { AMapInstance } from './mapTypes';

const DEFAULT_CENTER = {
  lng: 121.4737,
  lat: 31.2304
};
const SELECTION_POINT = {
  xRatio: 0.5,
  yRatio: 0.5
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

    function getSelectionLocation() {
      const container = containerRef.current;
      const map = mapRef.current!;

      if (!container || !window.AMap || !map.containerToLngLat) {
        const center = map.getCenter();
        return {
          lng: Number(center.getLng().toFixed(6)),
          lat: Number(center.getLat().toFixed(6))
        };
      }

      const selected = map.containerToLngLat(new window.AMap.Pixel(
        container.clientWidth * SELECTION_POINT.xRatio,
        container.clientHeight * SELECTION_POINT.yRatio
      ));

      return {
        lng: Number(selected.getLng().toFixed(6)),
        lat: Number(selected.getLat().toFixed(6))
      };
    }

    return {
      getCenter() {
        return getSelectionLocation();
      },
      locate() {
        return locateWithAmap();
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
        const map = mapRef.current!;
        console.info('[map:moveTo:start]', {
          target: location,
          zoom,
          selectionPoint: SELECTION_POINT
        });
        map.setZoomAndCenter(zoom, [location.lng, location.lat]);
      },
      clearRoutes() {
        rendererRef.current!.clearRoutes();
      }
    };

    function locateWithAmap() {
      return new Promise<{ lng: number; lat: number }>((resolve, reject) => {
        const amap = window.AMap;

        if (!amap?.plugin) {
          reject(new Error('定位服务未加载'));
          return;
        }

        amap.plugin('AMap.Geolocation', () => {
          if (!amap.Geolocation) {
            reject(new Error('定位服务未加载'));
            return;
          }

          const geolocation = new amap.Geolocation({
            enableHighAccuracy: true,
            timeout: 10000,
            convert: true,
            GeoLocationFirst: true,
            noIpLocate: 3,
            noGeoLocation: 0
          });

          geolocation.getCurrentPosition((status, result) => {
            const position = result.position;
            const locationType = String(result.location_type || result.type || '').toLowerCase();
            const accuracy = Number(result.accuracy || Number.POSITIVE_INFINITY);
            const rawLocation = position
              ? {
                  lng: Number(position.getLng().toFixed(6)),
                  lat: Number(position.getLat().toFixed(6))
                }
              : null;
            const accepted = status === 'complete' && Boolean(position) && isPreciseLocation(locationType, accuracy);

            console.info('[map:geolocation]', {
              status,
              locationType,
              accuracy: Number.isFinite(accuracy) ? accuracy : null,
              accepted,
              position: rawLocation,
              message: result.message,
              info: result.info
            });

            if (accepted && rawLocation) {
              resolve(rawLocation);
              return;
            }

            reject(new Error(getLocationRejectReason(status, locationType, accuracy, result)));
          });
        });
      });
    }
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

function isPreciseLocation(locationType: string, accuracy: number) {
  if (locationType === 'ip' || locationType === 'ipcity') {
    return false;
  }

  if (locationType.includes('h5') || locationType.includes('html5') || locationType.includes('sdk')) {
    return !Number.isFinite(accuracy) || accuracy <= 200;
  }

  return Number.isFinite(accuracy) && accuracy <= 200;
}

function getLocationRejectReason(status: string, locationType: string, accuracy: number, result: { message?: string; info?: string }) {
  if (status !== 'complete') {
    return result.message || result.info || '定位服务未返回可用位置';
  }

  if (locationType === 'ip' || locationType === 'ipcity') {
    return '定位结果是 IP 粗定位，已拒绝移动地图';
  }

  if (Number.isFinite(accuracy) && accuracy > 200) {
    return `定位精度约 ${Math.round(accuracy)}m，已拒绝移动地图`;
  }

  return `定位类型 ${locationType || 'unknown'} 不可信，已拒绝移动地图`;
}
