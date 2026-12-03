import type { Response, RequestHandler } from 'express';
import { authService } from '../services/index.js';
import { AppError } from '../lib/errors.js';
import { readToken } from '../lib/token.js';
import type { Customer } from '../types/index.js';

export const TOKEN_EXPIRED_MESSAGE = 'Your session has ended. Please log in again.';
export const LOGIN_REQUIRED_MESSAGE = 'Please log in to continue.';

// Only logged-in customers get past this middleware (US-WS-02: orders can only be placed while logged in).
// 1. The JWT in "Authorization: Bearer <token>" must be signed by us and not expired.
//    An expired token gets its own code, TOKEN_EXPIRED, so the frontend can say the session has ended.
// 2. Its session must still exist: after logging out, the token no longer works.
// The customer is put on res.locals, so the route reads it with currentCustomer(res).
export const requireLogin: RequestHandler = (req, res, next) => {
  const result = readToken(req.headers.authorization);
  if ('problem' in result) {
    if (result.problem === 'TokenExpired') {
      next(new AppError(401, 'TOKEN_EXPIRED', TOKEN_EXPIRED_MESSAGE));
      return;
    }
    next(new AppError(401, 'TOKEN_MISSING_OR_INVALID', LOGIN_REQUIRED_MESSAGE));
    return;
  }

  authService
    .findCustomerBySession(result.claims.jti, result.claims.sub)
    .then((customer) => {
      if (!customer) {
        next(new AppError(401, 'TOKEN_MISSING_OR_INVALID', LOGIN_REQUIRED_MESSAGE));
        return;
      }
      res.locals.customer = customer;
      next();
    })
    .catch(next);
};

export function currentCustomer(res: Response): Customer {
  return res.locals.customer as Customer;
}
