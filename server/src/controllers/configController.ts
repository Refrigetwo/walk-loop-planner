import type { RequestHandler } from 'express';
import type { Env } from '../config/env.js';
import { ok } from '../utils/response.js';

export function createConfigController(env: Env): RequestHandler {
  return (_req, res) => {
    res.json(ok({
      amapJsKey: env.amapJsKey,
      amapJsSecurityCode: env.amapJsSecurityCode,
      appVersion: env.appVersion,
      defaults: {
        targetDistanceKm: 2,
        minDistanceKm: 1,
        maxDistanceKm: 25,
        distanceStepKm: 0.1
      }
    }));
  };
}
