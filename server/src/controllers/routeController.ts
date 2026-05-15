import type { RequestHandler } from 'express';
import type { AmapClient } from '../clients/amapClient.js';
import { generateRoutes, parseRouteRequest } from '../services/routeGenerator.js';
import type { MemoryCache } from '../utils/cache.js';
import { stableStringify } from '../utils/cache.js';
import { ok } from '../utils/response.js';

type Dependencies = {
  amapClient: AmapClient;
  routeCache: MemoryCache<Awaited<ReturnType<typeof generateRoutes>>>;
};

export function createRouteController(deps: Dependencies): RequestHandler {
  return async (req, res, next) => {
    try {
      const routeRequest = parseRouteRequest(req.body);
      const cacheKey = stableStringify(routeRequest);
      const cached = deps.routeCache.get(cacheKey);

      if (cached) {
        res.json(ok(cached));
        return;
      }

      const data = await generateRoutes(routeRequest, deps.amapClient);
      deps.routeCache.set(cacheKey, data);
      res.json(ok(data));
    } catch (error) {
      next(error);
    }
  };
}
