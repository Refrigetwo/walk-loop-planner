import type { ErrorRequestHandler } from 'express';
import { AppError } from '../utils/errors.js';
import { fail } from '../utils/response.js';

export const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof AppError) {
    res.status(error.statusCode).json(fail(error.code, error.message));
    return;
  }

  console.error(error);
  res.status(500).json(fail('INTERNAL_ERROR', 'Internal server error.'));
};
