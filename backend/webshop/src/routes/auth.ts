import { Router } from 'express';
import { z } from 'zod';
import { authService } from '../services/index.js';
import { asyncHandler } from '../middleware/errorHandling.js';
import { currentCustomer, requireLogin } from '../middleware/auth.js';
import { createMeta } from '../lib/messages.js';
import { ACCOUNT_TYPES, customerTypeFor } from '../lib/accounts.js';
import { MIN_PASSWORD_LENGTH } from '../lib/password.js';
import { readToken } from '../lib/token.js';
import type { AccountSummary, Customer } from '../types/index.js';
import type { LoginResult } from '../services/AuthService.js';

export const authRouter = Router();

const email = z
  .string({ required_error: 'Please enter your email address.' })
  .trim()
  .toLowerCase()
  .email('Please enter a valid email address.');

function name(missing: string) {
  return z
    .string({ required_error: missing })
    .trim()
    .min(1, missing)
    .max(100, 'A name can have at most 100 characters.');
}

// An optional text field: spaces are trimmed and an empty field becomes null
const optionalText = z
  .string()
  .trim()
  .max(100, 'This field can have at most 100 characters.')
  .nullish()
  .transform((value) => (value ? value : null));

// US-WS-01: name, email address, password and account type, plus an optional address.
// The company name is checked in AuthService, because it is only required for a business account.
const registerSchema = z.object({
  first_name: name('Please enter your first name.'),
  last_name: name('Please enter your last name.'),
  email,
  password: z
    .string({ required_error: 'Please choose a password.' })
    .min(MIN_PASSWORD_LENGTH, `Your password needs at least ${MIN_PASSWORD_LENGTH} characters.`),
  account_type: z.enum(ACCOUNT_TYPES, { errorMap: () => ({ message: 'Please choose a personal or a business account.' }) }),
  company_name: z.string().max(100, 'A company name can have at most 100 characters.').nullish(),
  street: optionalText,
  house_number: optionalText,
  postal_code: optionalText,
  city: optionalText,
  country: optionalText
    .refine((value) => value === null || /^[A-Za-z]{2}$/.test(value), 'Please enter a 2-letter country code, for example NL.')
    .transform((value) => value?.toUpperCase() ?? null),
});

// US-WS-02: email address and password
const loginSchema = z.object({
  email,
  password: z.string({ required_error: 'Please enter your password.' }).min(1, 'Please enter your password.'),
});

export function toAccountSummary(customer: Customer): AccountSummary {
  return {
    email: customer.email,
    first_name: customer.firstName,
    last_name: customer.lastName,
    account_type: customer.accountType,
    company_name: customer.companyName,
    customer_type: customerTypeFor(customer.accountType),
    address: {
      street: customer.street,
      house_number: customer.houseNumber,
      postal_code: customer.postalCode,
      city: customer.city,
      country: customer.country,
    },
  };
}

function toSessionData(result: LoginResult) {
  return {
    token: result.token,
    expires_at: result.expiresAt.toISOString(),
    customer: toAccountSummary(result.customer),
  };
}

// POST /api/auth/register – create an account and log in straight away (US-WS-01)
authRouter.post('/register', asyncHandler(async (req, res) => {
  const input = registerSchema.parse(req.body);
  const result = await authService.register(input);
  res.status(201).json({ meta: createMeta('account_registered'), data: toSessionData(result) });
}));

// POST /api/auth/login – returns a signed JWT that lasts 7 days (US-WS-02)
authRouter.post('/login', asyncHandler(async (req, res) => {
  const input = loginSchema.parse(req.body);
  const result = await authService.login(input.email, input.password);
  res.json({ meta: createMeta('logged_in'), data: toSessionData(result) });
}));

// POST /api/auth/logout – ends the session of the token, so it no longer works (US-WS-02).
// Always 204: logging out without a (valid) token, or twice, is not an error.
authRouter.post('/logout', asyncHandler(async (req, res) => {
  const result = readToken(req.headers.authorization, { ignoreExpiration: true });
  if ('claims' in result) {
    await authService.logout(result.claims.jti);
  }
  res.status(204).end();
}));

// GET /api/auth/me – the logged-in customer
authRouter.get('/me', requireLogin, (_req, res) => {
  res.json({ meta: createMeta('account'), data: { customer: toAccountSummary(currentCustomer(res)) } });
});
