import { AlertCircle, Check, LocateFixed, Loader2, MapPin, RotateCw, Search, Settings, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { generateRoutes, getHealth, getPublicConfig, reverseGeocode, searchPlace } from './api';
import { useAmap } from './features/map/useAmap';
import type { ApiError, HealthStatus, Location, PlaceSearchResult, Preferences, PublicConfig, RouteCandidate, RouteDebugAttempt } from './types';

type GenerationStage = 'idle' | 'preparing' | 'sampling' | 'routing' | 'filtering' | 'done' | 'failed';

const STAGE_TEXT: Record<GenerationStage, string> = {
  idle: '等待生成',
  preparing: '正在准备参数',
  sampling: '正在生成候选点',
  routing: '正在计算步行路线',
  filtering: '正在筛选接近目标距离的路线',
  done: '路线已生成',
  failed: '生成失败'
};

const ERROR_TEXT: Record<string, string> = {
  VALIDATION_ERROR: '请检查起点或路线参数。',
  AMAP_REQUEST_FAILED: '地图服务暂时不可用，请稍后重试。',
  LOCATION_FAILED: '定位失败，请继续手动拖动地图选点。',
  NO_ROUTE_FOUND: '附近未找到满足条件的路线。',
  RATE_LIMITED: '生成太频繁，请稍后再试。',
  CONFIG_ERROR: '服务配置不完整。',
  INTERNAL_ERROR: '服务异常，请稍后重试。'
};

const DEBUG_STATUS_TEXT: Record<RouteDebugAttempt['status'], string> = {
  accepted: '接收',
  near_miss: '近似',
  out_of_range: '距离不符',
  edge_mismatch: '绕路过多'
};

const runningStages: GenerationStage[] = ['preparing', 'sampling', 'routing', 'filtering'];
const ROUTE_SHAPE_TEXT: Record<Preferences['routeShape'], string> = {
  simple: '简单',
  balanced: '均衡',
  explore: '探索'
};

export function App() {
  const [config, setConfig] = useState<PublicConfig | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [origin, setOrigin] = useState<Location | null>(null);
  const [originAddress, setOriginAddress] = useState('');
  const [targetDistanceKm, setTargetDistanceKm] = useState(2);
  const [preferences, setPreferences] = useState<Preferences>({
    avoidMainRoads: false,
    preferGreen: false,
    randomness: 0.6,
    routeShape: 'balanced'
  });
  const [routes, setRoutes] = useState<RouteCandidate[]>([]);
  const [selectedRouteId, setSelectedRouteId] = useState<string | null>(null);
  const [stage, setStage] = useState<GenerationStage>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<ApiError | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [relaxedLastTry, setRelaxedLastTry] = useState(false);
  const [locating, setLocating] = useState(false);
  const [debugEnabled, setDebugEnabled] = useState(false);
  const [debugAttempts, setDebugAttempts] = useState<RouteDebugAttempt[]>([]);
  const [placeKeyword, setPlaceKeyword] = useState('');
  const [placeResults, setPlaceResults] = useState<PlaceSearchResult[]>([]);
  const [searchingPlace, setSearchingPlace] = useState(false);
  const [pendingPlaceName, setPendingPlaceName] = useState('');
  const progressTimerRef = useRef<number | null>(null);

  const { containerRef, mapReady, mapError, mapApi, updateRouteSelection } = useAmap(config);
  const selectedRoute = routes.find((route) => route.id === selectedRouteId) || null;

  useEffect(() => {
    Promise.all([getPublicConfig(), getHealth()])
      .then(([publicConfig, healthStatus]) => {
        setConfig(publicConfig);
        setHealth(healthStatus);
        setTargetDistanceKm(publicConfig.defaults.targetDistanceKm);
      })
      .catch((err: ApiError) => {
        setError(err);
      });
  }, []);

  useEffect(() => {
    updateRouteSelection(selectedRouteId);
  }, [selectedRouteId, updateRouteSelection]);

  useEffect(() => {
    if (!mapApi) {
      return;
    }

    if (debugEnabled) {
      mapApi.renderDebugAttempts(debugAttempts);
    } else {
      mapApi.clearDebugAttempts();
    }
  }, [debugEnabled, debugAttempts, mapApi]);

  useEffect(() => {
    return () => {
      stopProgress();
    };
  }, []);

  const canGenerate = Boolean(origin && mapReady && !runningStages.includes(stage));
  const progressWidth = useMemo(() => `${progress}%`, [progress]);

  async function confirmOrigin() {
    if (!mapApi) {
      return;
    }

    const center = mapApi.getCenter();
    setOrigin(center);
    setOriginAddress('正在解析位置...');
    setPendingPlaceName('');
    setError(null);

    try {
      const result = await reverseGeocode(center);
      setOriginAddress(result.formattedAddress);
    } catch (err) {
      setOriginAddress(`${center.lng.toFixed(5)}, ${center.lat.toFixed(5)}`);
      setError(err as ApiError);
    }
  }

  function locateMe() {
    if (!mapApi) {
      setError({ code: 'VALIDATION_ERROR', message: '当前浏览器不支持定位。' });
      return;
    }

    setLocating(true);
    setError(null);

    mapApi.locate()
      .then((location) => {
        mapApi.moveTo(location, 16);
        setOrigin(null);
        setOriginAddress('');
        setPendingPlaceName('当前位置');
      })
      .catch((err: Error) => {
        setError({ code: 'LOCATION_FAILED', message: err.message || '定位失败，请继续手动拖动地图选点。' });
      })
      .finally(() => {
        setLocating(false);
      });
  }

  async function handlePlaceSearch() {
    if (!mapApi || placeKeyword.trim().length < 2) {
      return;
    }

    setSearchingPlace(true);
    setError(null);

    try {
      const data = await searchPlace({
        keyword: placeKeyword.trim(),
        center: mapApi.getCenter()
      });
      setPlaceResults(data.places);
      if (data.places.length === 0) {
        setError({ code: 'VALIDATION_ERROR', message: '未搜索到地点。' });
      }
    } catch (err) {
      setError(err as ApiError);
    } finally {
      setSearchingPlace(false);
    }
  }

  function selectPlace(place: PlaceSearchResult) {
    mapApi?.moveTo(place.location, 17);
    setOrigin(null);
    setOriginAddress('');
    setPendingPlaceName(place.name);
    setPlaceResults([]);
    setRoutes([]);
    setSelectedRouteId(null);
    mapApi?.clearRoutes();
  }

  async function handleGenerate(relaxed: boolean) {
    if (!origin) {
      return;
    }

    setError(null);
    setRoutes([]);
    setSelectedRouteId(null);
    setDebugAttempts([]);
    setRelaxedLastTry(relaxed);
    mapApi?.clearRoutes();
    mapApi?.clearDebugAttempts();
    runProgress(targetDistanceKm, preferences.routeShape);

    try {
      const data = await generateRoutes({
        origin,
        targetDistanceKm,
        preferences,
        relaxed,
        debug: debugEnabled
      });

      setRoutes(data.routes);
      setDebugAttempts(data.meta.debugAttempts || []);
      setSelectedRouteId(data.routes[0]?.id || null);
      mapApi?.renderRoutes(data.routes, data.routes[0]?.id || null);
      if (debugEnabled) {
        mapApi?.renderDebugAttempts(data.meta.debugAttempts || []);
      }
      setStage('done');
      setProgress(100);
    } catch (err) {
      setStage('failed');
      setProgress(100);
      setError(err as ApiError);
    } finally {
      stopProgress();
    }
  }

  function runProgress(distanceKm: number, routeShape: Preferences['routeShape']) {
    stopProgress();
    setStage('preparing');
    setProgress(8);

    const startedAt = Date.now();
    const durationMs = estimateGenerationDurationMs(distanceKm, routeShape);

    progressTimerRef.current = window.setInterval(() => {
      const elapsed = Date.now() - startedAt;
      const ratio = elapsed / durationMs;
      const eased = 1 - Math.exp(-2.2 * ratio);
      const nextProgress = Math.min(99, Math.round(20 + eased * 79));

      if (elapsed > 400) {
        setStage('filtering');
      } else if (elapsed > 160) {
        setStage('sampling');
      }

      setProgress((current) => Math.max(current, nextProgress));
    }, 250);
  }

  function stopProgress() {
    if (progressTimerRef.current !== null) {
      window.clearInterval(progressTimerRef.current);
      progressTimerRef.current = null;
    }
  }

  function estimateGenerationDurationMs(distanceKm: number, routeShape: Preferences['routeShape']) {
    const baseFrames = distanceKm > 12
      ? 30
      : distanceKm > 5
        ? 45
        : 60;
    const frames = routeShape === 'simple'
      ? Math.max(20, Math.round(baseFrames * 0.75))
      : routeShape === 'explore'
        ? Math.round(baseFrames * 1.1)
        : baseFrames;
    const expectedFrames = Math.max(8, Math.round(frames * 0.92));

    return Math.max(24000, expectedFrames * 4 * 420);
  }

  return (
    <main className="appShell">
      <section className="mapSurface">
        <div ref={containerRef} className="mapCanvas" />
        <div className="crosshair" aria-hidden="true">
          <span />
        </div>
        {!mapReady && (
          <div className="mapOverlay">
            <Loader2 className="spin" size={22} />
            <span>{mapError || '正在加载地图'}</span>
          </div>
        )}
      </section>

      <header className="topBar">
        <div>
          <strong>散步规划</strong>
          <span>{mapReady ? '地图已就绪' : '地图加载中'}</span>
        </div>
        <button className="iconButton" type="button" aria-label="设置" onClick={() => setSettingsOpen(true)}>
          <Settings size={20} />
        </button>
      </header>

      <section className="bottomSheet">
        <div className="sheetHandle" />

        <div className="originRow">
          <div className="originText">
            <MapPin size={18} />
            <div>
              <span>{origin ? '起点已确认' : pendingPlaceName ? '待确认' : '拖动地图选择起点'}</span>
              <strong>
                {origin
                  ? originAddress || `${origin.lng}, ${origin.lat}`
                  : pendingPlaceName
                    ? pendingPlaceName
                    : '将准星对准起点后确认'}
              </strong>
            </div>
          </div>
          <div className="originActions">
            <button type="button" className="secondarySmall" disabled={!mapReady || locating} onClick={locateMe}>
              {locating ? <Loader2 className="spin" size={16} /> : <LocateFixed size={16} />}
              定位
            </button>
            <button type="button" className="primarySmall" disabled={!mapReady} onClick={confirmOrigin}>
              <Check size={16} />
              设为起点
            </button>
          </div>
        </div>

        <div className="placeSearch">
          <div className="searchInputRow">
            <Search size={17} />
            <input
              type="search"
              placeholder="搜索地点"
              value={placeKeyword}
              onChange={(event) => setPlaceKeyword(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  void handlePlaceSearch();
                }
              }}
            />
            <button type="button" disabled={!mapReady || searchingPlace || placeKeyword.trim().length < 2} onClick={handlePlaceSearch}>
              {searchingPlace ? <Loader2 className="spin" size={15} /> : '搜索'}
            </button>
          </div>

          {placeResults.length > 0 && (
            <div className="placeResults">
              {placeResults.map((place) => (
                <button key={place.id} type="button" onClick={() => selectPlace(place)}>
                  <strong>{place.name}</strong>
                  <span>{place.district || '未知区划'}</span>
                  <small>{place.address || '无详细地址'}</small>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="controlsGrid">
          <label className="controlBlock">
            <span>目标距离</span>
            <div className="rangeControl">
              <input
                type="range"
                min={config?.defaults.minDistanceKm || 1}
                max={config?.defaults.maxDistanceKm || 5}
                step={config?.defaults.distanceStepKm || 0.1}
                value={targetDistanceKm}
                onChange={(event) => setTargetDistanceKm(Number(event.target.value))}
              />
              <strong>{targetDistanceKm.toFixed(1)} km</strong>
            </div>
          </label>

          <label className="controlBlock">
            <span>路线形状</span>
            <div className="segmentedControl">
              {(['simple', 'balanced', 'explore'] as const).map((shape) => (
                <button
                  key={shape}
                  type="button"
                  className={preferences.routeShape === shape ? 'selected' : ''}
                  onClick={() => setPreferences((current) => ({
                    ...current,
                    routeShape: shape,
                    randomness: shape === 'simple' ? 0.2 : shape === 'explore' ? 0.9 : 0.6
                  }))}
                >
                  {ROUTE_SHAPE_TEXT[shape]}
                </button>
              ))}
            </div>
          </label>
        </div>

        <div className="toggleRow">
          <label>
            <input
              type="checkbox"
              checked={debugEnabled}
              onChange={(event) => setDebugEnabled(event.target.checked)}
            />
            调试轨迹
          </label>
        </div>

        <div className="actionRow">
          <button type="button" className="primaryButton" disabled={!canGenerate} onClick={() => handleGenerate(false)}>
            {runningStages.includes(stage) ? <Loader2 className="spin" size={18} /> : <RotateCw size={18} />}
            生成路线
          </button>
          <span>闭环模式</span>
        </div>

        {stage !== 'idle' && (
          <div className="progressBlock">
            <div>
              <span>{STAGE_TEXT[stage]}</span>
              <span>{progress}%</span>
            </div>
            <div className="progressTrack">
              <i style={{ width: progressWidth }} />
            </div>
          </div>
        )}

        {error && (
          <div className="errorBlock">
            <AlertCircle size={18} />
            <span>{ERROR_TEXT[error.code] || error.message}</span>
            <div>
              <button type="button" onClick={() => handleGenerate(false)} disabled={!origin}>重新生成</button>
              {error.code === 'NO_ROUTE_FOUND' && (
                <button type="button" onClick={() => handleGenerate(true)} disabled={!origin || relaxedLastTry}>放宽条件</button>
              )}
            </div>
          </div>
        )}

        {routes.length > 0 && (
          <div className="resultCount">找到 {routes.length} 条路线</div>
        )}

        {routes.length > 0 && (
          <div className="routeList">
            {routes.map((route) => (
              <button
                key={route.id}
                type="button"
                className={route.id === selectedRouteId ? 'routeCard selected' : 'routeCard'}
                onClick={() => setSelectedRouteId(route.id)}
              >
                <span>{route.labelText}</span>
                <strong>{(route.distanceMeters / 1000).toFixed(2)} km</strong>
                <small>{route.durationMinutes} min</small>
              </button>
            ))}
          </div>
        )}

        {selectedRoute && (
          <div className="selectedSummary">
            <SlidersHorizontal size={16} />
            <span>{selectedRoute.labelText} · {selectedRoute.summary}</span>
          </div>
        )}

        {debugEnabled && debugAttempts.length > 0 && (
          <div className="debugPanel">
            <div className="debugHeader">
              <span>调试轨迹</span>
              <strong>{debugAttempts.length} 次尝试</strong>
            </div>
            <div className="debugLegend">
              <span><i className="debugAccepted" />接收</span>
              <span><i className="debugNearMiss" />近似</span>
              <span><i className="debugRejected" />距离不符</span>
              <span><i className="debugEdge" />绕路过多</span>
            </div>
            <div className="debugList">
              {debugAttempts.slice(-8).reverse().map((attempt) => (
                <div key={attempt.attempt} className={attempt.selected ? 'debugAttempt selected' : 'debugAttempt'}>
                  <span>#{attempt.attempt}</span>
                  <strong>{(attempt.distanceMeters / 1000).toFixed(2)} km</strong>
                  <small>{DEBUG_STATUS_TEXT[attempt.status]} · {attempt.reason}</small>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {settingsOpen && (
        <div className="modalBackdrop" role="dialog" aria-modal="true">
          <section className="settingsModal">
            <div className="modalHeader">
              <strong>设置</strong>
              <button className="iconButton" type="button" aria-label="关闭设置" onClick={() => setSettingsOpen(false)}>
                <X size={20} />
              </button>
            </div>
            <dl>
              <div>
                <dt>应用版本</dt>
                <dd>{config?.appVersion || '-'}</dd>
              </div>
              <div>
                <dt>地图 JS Key</dt>
                <dd>{health?.checks.amapJsKey ? '已配置' : '未配置'}</dd>
              </div>
              <div>
                <dt>JS 安全密钥</dt>
                <dd>{health?.checks.amapJsSecurityCode ? '已配置' : '未配置'}</dd>
              </div>
              <div>
                <dt>WebService Key</dt>
                <dd>{health?.checks.amapWebServiceKey ? '已配置' : '未配置'}</dd>
              </div>
            </dl>
          </section>
        </div>
      )}
    </main>
  );
}
