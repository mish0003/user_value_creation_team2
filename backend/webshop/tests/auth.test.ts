import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';

// Replace the real services with fake ones, so the test does not need the SQLite database.
// The JWTs are real: vitest.config.ts sets JWT_SECRET=test-secret.
const { register, login, logout, findCustomerBySession } = vi.hoisted(() => ({
  register: vi.fn(), login: vi.fn(), logout: vi.fn(), findCustomerBySession: vi.fn(),
}));
vi.mock('../src/services/index.js', () => ({
  orderService: { getOrders: vi.fn(), placeOrder: vi.fn() },
  authService: { register, login, logout, findCustomerBySession },
}));
import { AppError } from '../src/lib/errors.js';
import { signToken } from '../src/lib/token.js';
import { app } from '../src/app.js';

const zeelandEvents = {
  id: 2, email: 'orders@zeelandevents.example', firstName: 'Jan', lastName: 'Bakker', accountType: 'business', companyName: 'Zeeland Events',
  street: 'Edisonweg', houseNumber: '4', postalCode: '4382 NW', city: 'Vlissingen', country: 'NL',
};
const session = { customer: zeelandEvents, token: 'new-token', expiresAt: new Date('2026-12-10T10:00:00Z') };
const sessionData = {
  token: 'new-token',
  expires_at: '2026-12-10T10:00:00.000Z',
  customer: {
    email: 'orders@zeelandevents.example', first_name: 'Jan', last_name: 'Bakker',
    account_type: 'business', company_name: 'Zeeland Events', customer_type: 'B2B',
    address: { street: 'Edisonweg', house_number: '4', postal_code: '4382 NW', city: 'Vlissingen', country: 'NL' },
  },
};

let server: Server;
let baseUrl: string;

beforeAll(() => {
  server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  baseUrl = `http://localhost:${port}`;
});

afterAll(() => {
  server.close();
});

beforeEach(() => {
  vi.resetAllMocks();
});

function post(path: string, body: unknown, token?: string) {
  return fetch(`${baseUrl}/api/auth${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

describe('POST /api/auth/register (US-WS-01)', () => {
  const form = {
    first_name: 'Jan', last_name: 'Bakker', email: 'Orders@ZeelandEvents.example ', password: 'supersecret1',
    account_type: 'business', company_name: 'Zeeland Events',
  };

  it('creates the account, logs in and returns 201 with the token and the B2B customer type', async () => {
    register.mockResolvedValue(session);

    const response = await post('/register', form);
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.meta).toMatchObject({ message_type: 'account_registered', source: 'webshop', version: 1 });
    expect(body.data).toEqual(sessionData);
    // The email address is trimmed and put in lower case before it reaches the service; no address means null
    expect(register).toHaveBeenCalledWith({
      ...form, email: 'orders@zeelandevents.example',
      street: null, house_number: null, postal_code: null, city: null, country: null,
    });
  });

  it('accepts an optional address: trimmed, empty fields become null, country in capitals', async () => {
    register.mockResolvedValue(session);

    const response = await post('/register', {
      ...form, street: ' Edisonweg ', house_number: '4', postal_code: '', city: 'Vlissingen', country: 'nl',
    });

    expect(response.status).toBe(201);
    expect(register.mock.calls[0][0]).toMatchObject({
      street: 'Edisonweg', house_number: '4', postal_code: null, city: 'Vlissingen', country: 'NL',
    });
  });

  it('rejects a country that is not a 2-letter code', async () => {
    const response = await post('/register', { ...form, country: 'Netherlands' });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.details).toEqual([{ field: 'country', message: 'Please enter a 2-letter country code, for example NL.' }]);
    expect(register).not.toHaveBeenCalled();
  });

  it('asks for name, email address, password and account type', async () => {
    const response = await post('/register', {});
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details).toEqual(expect.arrayContaining([
      { field: 'first_name', message: 'Please enter your first name.' },
      { field: 'last_name', message: 'Please enter your last name.' },
      { field: 'email', message: 'Please enter your email address.' },
      { field: 'password', message: 'Please choose a password.' },
      { field: 'account_type', message: 'Please choose a personal or a business account.' },
    ]));
    expect(register).not.toHaveBeenCalled();
  });

  it('rejects a wrong email address, a short password and an unknown account type', async () => {
    const response = await post('/register', { ...form, email: 'not-an-email', password: 'short', account_type: 'admin' });
    const body = await response.json();

    expect(response.status).toBe(400);
    expect(body.error.details).toEqual(expect.arrayContaining([
      { field: 'email', message: 'Please enter a valid email address.' },
      { field: 'password', message: 'Your password needs at least 8 characters.' },
      { field: 'account_type', message: 'Please choose a personal or a business account.' },
    ]));
  });

  it('passes 400 for a business account without a company name on', async () => {
    register.mockRejectedValue(new AppError(400, 'VALIDATION_ERROR', 'Please enter the name of your company.', [
      { field: 'company_name', message: 'Please enter the name of your company.' },
    ]));
    const response = await post('/register', { ...form, company_name: '' });
    expect(response.status).toBe(400);
    expect((await response.json()).error.details[0].field).toBe('company_name');
  });

  it('passes 409 DUPLICATE for an email address that is already registered on', async () => {
    register.mockRejectedValue(new AppError(409, 'DUPLICATE', 'There is already an account with this email address. Please log in.'));
    const response = await post('/register', form);
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe('DUPLICATE');
  });
});

describe('POST /api/auth/login (US-WS-02)', () => {
  it('returns the token and the customer', async () => {
    login.mockResolvedValue(session);

    const response = await post('/login', { email: 'orders@zeelandevents.example', password: 'supersecret1' });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.meta.message_type).toBe('logged_in');
    expect(body.data).toEqual(sessionData);
    expect(login).toHaveBeenCalledWith('orders@zeelandevents.example', 'supersecret1');
  });

  it('returns one general 401 error when the login fails', async () => {
    login.mockRejectedValue(new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.'));

    const response = await post('/login', { email: 'orders@zeelandevents.example', password: 'wrong' });
    const body = await response.json();

    expect(response.status).toBe(401);
    expect(body.error).toEqual({ code: 'INVALID_CREDENTIALS', message: 'Email or password is incorrect.' });
  });

  it('returns 400 when a field is empty, without trying to log in', async () => {
    const response = await post('/login', { email: '', password: '' });
    expect(response.status).toBe(400);
    expect(login).not.toHaveBeenCalled();
  });
});

describe('POST /api/auth/logout (US-WS-02)', () => {
  it('ends the session of the token and returns 204', async () => {
    const { token } = signToken(2, 'business', 'session-9');
    const response = await post('/logout', {}, token);
    expect(response.status).toBe(204);
    expect(logout).toHaveBeenCalledWith('session-9');
  });

  it('returns 204 without a valid token too, so logging out twice is not an error', async () => {
    expect((await post('/logout', {})).status).toBe(204);
    expect((await post('/logout', {}, 'not-a-jwt')).status).toBe(204);
    expect(logout).not.toHaveBeenCalled();
  });
});

describe('GET /api/auth/me', () => {
  function me(token?: string) {
    return fetch(`${baseUrl}/api/auth/me`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  }

  it('returns the logged-in customer', async () => {
    findCustomerBySession.mockResolvedValue(zeelandEvents);
    const { token } = signToken(2, 'business', 'session-9');

    const response = await me(token);
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.data.customer).toEqual(sessionData.customer);
    expect(findCustomerBySession).toHaveBeenCalledWith('session-9', 2);
  });

  it('returns 401 TOKEN_MISSING_OR_INVALID without a token, with a forged token, or after logging out', async () => {
    findCustomerBySession.mockResolvedValue(null);
    const { token } = signToken(2, 'business', 'logged-out-session');

    for (const response of [await me(), await me('not-a-jwt'), await me(token)]) {
      expect(response.status).toBe(401);
      expect((await response.json()).error).toEqual({ code: 'TOKEN_MISSING_OR_INVALID', message: 'Please log in to continue.' });
    }
  });

  it('returns 401 TOKEN_EXPIRED for an expired token', async () => {
    process.env.JWT_EXPIRES_IN = '-1s';
    const { token } = signToken(2, 'business', 'session-9');
    delete process.env.JWT_EXPIRES_IN;

    const response = await me(token);
    expect(response.status).toBe(401);
    expect((await response.json()).error).toEqual({ code: 'TOKEN_EXPIRED', message: 'Your session has ended. Please log in again.' });
    expect(findCustomerBySession).not.toHaveBeenCalled();
  });
});
