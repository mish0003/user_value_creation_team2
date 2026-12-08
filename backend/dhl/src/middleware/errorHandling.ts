import { Request, Response, NextFunction, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { createMeta } from '../lib/messages.js';

export class ConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConflictError';
  }
}

export const asyncHandler = (fn: RequestHandler): RequestHandler =>
  (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const errorHandler = (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ConflictError) {
    res.status(409).json({
      meta: createMeta('error'),
      error: {
        code: 'CONFLICT',
        message: err.message,
      },
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      meta: createMeta('error'),
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request fields',
        details: err.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        })),
      },
    });
    return;
  }

  console.error(err);
  res.status(500).json({
    meta: createMeta('error'),
    error: {
      code: 'INTERNAL_ERROR',
      message: err instanceof Error ? err.message : 'Something went wrong',
    },
  });
};
