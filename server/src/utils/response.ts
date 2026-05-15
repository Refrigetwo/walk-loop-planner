import type { ErrorCode } from './errors.js';

export function ok<T>(data: T) {
  return {
    ok: true,
    data,
    error: null
  };
}

export function fail(code: ErrorCode, message: string) {
  return {
    ok: false,
    data: null,
    error: {
      code,
      message
    }
  };
}
