import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConfigController } from './controllers/configController.js';
import { createHealthController } from './controllers/healthController.js';
import { createCoordinateConvertController, createReverseGeocodeController, createSearchPlaceController } from './controllers/mapController.js';
import { createRouteController } from './controllers/routeController.js';
import type { Env } from './config/env.js';
import { createAmapClient } from './clients/amapClient.js';
import { errorHandler } from './middleware/errorHandler.js';
import { createMemoryCache } from './utils/cache.js';
import { createRouteRateLimit } from './middleware/routeRateLimit.js';
import type { ConvertCoordinateResponse, ReverseGeocodeResponse, SearchPlaceResponse } from './controllers/mapController.js';
import type { GenerateRoutesResponse } from './services/routeGenerator.js';

export function createApp(env: Env) {
  const app = express();
  const amapClient = createAmapClient(env);
  const reverseGeocodeCache = createMemoryCache<ReverseGeocodeResponse>({ ttlMs: 60 * 60 * 1000 });
  const coordinateConvertCache = createMemoryCache<ConvertCoordinateResponse>({ ttlMs: 24 * 60 * 60 * 1000 });
  const placeSearchCache = createMemoryCache<SearchPlaceResponse>({ ttlMs: 10 * 60 * 1000 });
  const routeCache = createMemoryCache<GenerateRoutesResponse>({ ttlMs: 5 * 60 * 1000 });
  const routeRateLimit = createRouteRateLimit({
    perMinute: 5,
    perDay: 50
  });

  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '64kb' }));

  app.post('/api/config/public', createConfigController(env));
  app.post('/api/health', createHealthController(env));
  app.post('/api/map/reverse-geocode', createReverseGeocodeController({ amapClient, reverseGeocodeCache }));
  app.post('/api/map/convert-coordinate', createCoordinateConvertController({ amapClient, coordinateConvertCache }));
  app.post('/api/map/search-place', createSearchPlaceController({ amapClient, placeSearchCache }));
  app.post('/api/route/generate', routeRateLimit, createRouteController({ amapClient, routeCache }));

  const staticDir = getStaticDir();
  app.use(express.static(staticDir));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/')) {
      next();
      return;
    }

    res.sendFile(path.join(staticDir, 'index.html'), (err) => {
      if (err) {
        res.status(404).send('Frontend build not found.');
      }
    });
  });

  app.use(errorHandler);

  return app;
}

function getStaticDir() {
  const currentFile = fileURLToPath(import.meta.url);
  return path.resolve(path.dirname(currentFile), '../public');
}
