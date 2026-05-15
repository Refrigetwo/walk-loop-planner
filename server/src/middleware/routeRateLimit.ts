import type { RequestHandler } from 'express';
import { AppError } from '../utils/errors.js';

type Options = {
  perMinute: number;
  perDay: number;
};

type Bucket = {
  minuteCount: number;
  minuteResetAt: number;
  dayCount: number;
  dayResetAt: number;
};

export function createRouteRateLimit(options: Options): RequestHandler {
  const buckets = new Map<string, Bucket>();

  return (req, _res, next) => {
    const now = Date.now();
    const key = req.ip || 'unknown';
    const bucket = buckets.get(key) || createBucket(now);

    if (now > bucket.minuteResetAt) {
      bucket.minuteCount = 0;
      bucket.minuteResetAt = now + 60 * 1000;
    }

    if (now > bucket.dayResetAt) {
      bucket.dayCount = 0;
      bucket.dayResetAt = now + 24 * 60 * 60 * 1000;
    }

    bucket.minuteCount += 1;
    bucket.dayCount += 1;
    buckets.set(key, bucket);

    if (bucket.minuteCount > options.perMinute || bucket.dayCount > options.perDay) {
      next(new AppError('RATE_LIMITED', 'Route generation limit exceeded.', 429));
      return;
    }

    next();
  };
}

function createBucket(now: number): Bucket {
  return {
    minuteCount: 0,
    minuteResetAt: now + 60 * 1000,
    dayCount: 0,
    dayResetAt: now + 24 * 60 * 60 * 1000
  };
}
