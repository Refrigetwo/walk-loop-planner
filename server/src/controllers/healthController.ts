import type { RequestHandler } from 'express';
import type { Env } from '../config/env.js';
import { ok } from '../utils/response.js';

export function createHealthController(env: Env): RequestHandler {
  return (_req, res) => {
    res.json(ok({
      status: 'ok',
      version: env.appVersion,
      checks: {
        amapJsKey: Boolean(env.amapJsKey),
        amapJsSecurityCode: Boolean(env.amapJsSecurityCode),
        amapWebServiceKey: Boolean(env.amapWebServiceKey)
      }
    }));
  };
}
