import { Request, Response, NextFunction, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { createMeta } from '../lib/messages.js';
import { AppError } from '../lib/errors.js';

export const asyncHandler = (fn: RequestHandler): RequestHandler =>
  (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Sends errors in the contract format: "meta" + "error" instead of "data" (contracts.md, section 2)
export const errorHandler = (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof ZodError) {
    // 400: a field is missing or has the wrong format; "details" lists the fields
    res.status(400).json({
      meta: createMeta('error'),
      error: {
        code: 'VALIDATION_ERROR',
        message: 'One or more fields are missing or have the wrong format',
        details: err.issues.map((issue) => ({ field: issue.path.join('.'), message: issue.message })),
      },
    });
    return;
  }

  // 400: the body is not valid JSON (express.json() could not read it), the same answer as the control tower gives.
  // Not a 500, because sending the same broken message again would never work.
  if (err instanceof SyntaxError && 'body' in err) {
    res.status(400).json({
      meta: createMeta('error'),
      error: { code: 'VALIDATION_ERROR', message: 'The request body must be valid JSON', details: [] },
    });
    return;
  }

  // Expected errors (e.g. 404 NOT_FOUND) keep their own status and code, plus "details" when there are any
  if (err instanceof AppError) {
    res.status(err.status).json({
      meta: createMeta('error'),
      error: { code: err.code, message: err.message, ...(err.details && { details: err.details }) },
    });
    return;
  }

  // 500: anything unexpected. Log it, so we can find the cause.
  console.error(err);
  res.status(500).json({
    meta: createMeta('error'),
    error: {
      code: 'INTERNAL_ERROR',
      message: err instanceof Error ? err.message : 'An unexpected error occurred',
    },
  });
};
