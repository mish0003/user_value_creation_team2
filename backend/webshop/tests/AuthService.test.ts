import { beforeEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { hashPassword, verifyPassword } from '../src/lib/password.js';

// Fake database, so the service can be tested on its own. vitest.config.ts sets JWT_SECRET=test-secret.
const { db } = vi.hoisted(() => ({
  db: {
    user: { findUnique: vi.fn(), create: vi.fn() },
    session: { create: vi.fn(), findUnique: vi.fn(), deleteMany: vi.fn() },
  },
}));
vi.mock('../src/lib/prisma.js', () => ({ prisma: db }));
import { AuthService, INVALID_CREDENTIALS_MESSAGE } from '../src/services/AuthService.js';

const service = new AuthService();

const personal = {
  first_name: 'Fiona', last_name: 'de Vries', email: 'Fiona@Example.com', password: 'supersecret1',
  account_type: 'personal' as const,
};
const business = {
  first_name: 'Jan', last_name: 'Bakker', email: 'orders@zeelandevents.example', password: 'supersecret1',
  account_type: 'business' as const, company_name: 'Zeeland Events',
};

function claimsOf(token: string) {
  return jwt.verify(token, 'test-secret', { algorithms: ['HS256'] }) as jwt.JwtPayload;
}

beforeEach(() => {
  vi.resetAllMocks();
  db.user.findUnique.mockResolvedValue(null);
  db.user.create.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
    Promise.resolve({ id: 7, email: data.email, firstName: data.firstName, lastName: data.lastName, accountType: data.accountType, companyName: data.companyName }));
  db.session.create.mockResolvedValue({});
});

describe('AuthService.register (US-WS-01)', () => {
  it('stores a personal account with a bcrypt hash and the email in lower case', async () => {
    await service.register(personal);

    const data = db.user.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ email: 'fiona@example.com', firstName: 'Fiona', lastName: 'de Vries', accountType: 'personal', companyName: null });
    expect(data.passwordHash).not.toBe('supersecret1');
    expect(await verifyPassword('supersecret1', data.passwordHash)).toBe(true);
  });

  it('stores the optional address, and null for the fields that were left empty', async () => {
    await service.register({ ...personal, street: 'Edisonweg', house_number: '4', postal_code: null, city: 'Vlissingen', country: 'NL' });
    expect(db.user.create.mock.calls[0][0].data).toMatchObject({
      street: 'Edisonweg', houseNumber: '4', postalCode: null, city: 'Vlissingen', country: 'NL',
    });

    await service.register(business);
    expect(db.user.create.mock.calls[1][0].data).toMatchObject({ street: null, houseNumber: null, postalCode: null, city: null, country: null });
  });

  it('stores a business account with its company name', async () => {
    await service.register(business);
    expect(db.user.create.mock.calls[0][0].data).toMatchObject({ accountType: 'business', companyName: 'Zeeland Events' });
  });

  it('refuses a business account without a company name and stores nothing', async () => {
    const error = await service.register({ ...business, company_name: ' ' }).catch((e) => e);
    expect(error).toMatchObject({ status: 400, code: 'VALIDATION_ERROR', details: [{ field: 'company_name', message: 'Please enter the name of your company.' }] });
    expect(db.user.create).not.toHaveBeenCalled();
  });

  it('refuses an email address that is already registered', async () => {
    db.user.findUnique.mockResolvedValue({ id: 1 });
    const error = await service.register(personal).catch((e) => e);
    expect(error).toMatchObject({ status: 409, code: 'DUPLICATE', message: 'There is already an account with this email address. Please log in.' });
    expect(db.user.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { email: 'fiona@example.com' } }));
    expect(db.user.create).not.toHaveBeenCalled();
  });

  it('turns the UNIQUE index error of a simultaneous registration into DUPLICATE', async () => {
    db.user.create.mockRejectedValue(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));
    await expect(service.register(personal)).rejects.toMatchObject({ status: 409, code: 'DUPLICATE' });
  });

  it('logs the new customer in straight away: a JWT plus a session row with the same id', async () => {
    const result = await service.register(business);

    const claims = claimsOf(result.token);
    expect(claims).toMatchObject({ sub: '7', account_type: 'business' });
    expect(result.expiresAt.getTime()).toBe(claims.exp! * 1000);
    expect(db.session.create).toHaveBeenCalledWith({ data: { id: claims.jti, userId: 7, expiresAt: result.expiresAt } });
  });
});

describe('AuthService.login (US-WS-02)', () => {
  let fionaRow: Record<string, unknown>;

  beforeEach(async () => {
    fionaRow = {
      id: 1, email: 'fiona@example.com', firstName: 'Fiona', lastName: 'de Vries', accountType: 'personal', companyName: null,
      passwordHash: await hashPassword('supersecret1'),
    };
  });

  it('logs in with email address and password and returns a signed JWT', async () => {
    db.user.findUnique.mockResolvedValue(fionaRow);

    const result = await service.login(' FIONA@example.com', 'supersecret1');

    expect(db.user.findUnique.mock.calls[0][0].where).toEqual({ email: 'fiona@example.com' });
    expect(result.customer).toEqual({ id: 1, email: 'fiona@example.com', firstName: 'Fiona', lastName: 'de Vries', accountType: 'personal', companyName: null });
    expect(result.customer).not.toHaveProperty('passwordHash');
    expect(claimsOf(result.token)).toMatchObject({ sub: '1', account_type: 'personal' });
    expect(db.session.create).toHaveBeenCalledTimes(1);
  });

  it('removes the customer\'s expired sessions when a new one starts', async () => {
    db.user.findUnique.mockResolvedValue(fionaRow);
    await service.login('fiona@example.com', 'supersecret1');
    expect(db.session.deleteMany).toHaveBeenCalledWith({ where: { userId: 1, expiresAt: { lt: expect.any(Date) } } });
  });

  it('gives every login a new session', async () => {
    db.user.findUnique.mockResolvedValue(fionaRow);
    const first = await service.login('fiona@example.com', 'supersecret1');
    const second = await service.login('fiona@example.com', 'supersecret1');
    expect(claimsOf(first.token).jti).not.toBe(claimsOf(second.token).jti);
  });

  it('gives the same general error for a wrong password and for an unknown email address', async () => {
    db.user.findUnique.mockResolvedValue(fionaRow);
    const wrongPassword = await service.login('fiona@example.com', 'wrong-password').catch((e) => e);

    db.user.findUnique.mockResolvedValue(null);
    const unknownEmail = await service.login('nobody@example.com', 'supersecret1').catch((e) => e);

    for (const error of [wrongPassword, unknownEmail]) {
      expect(error).toMatchObject({ status: 401, code: 'INVALID_CREDENTIALS', message: INVALID_CREDENTIALS_MESSAGE });
      expect(error.details).toBeUndefined();
    }
    expect(db.session.create).not.toHaveBeenCalled();
  });
});

describe('AuthService sessions (US-WS-02)', () => {
  const customer = { id: 1, email: 'fiona@example.com', firstName: 'Fiona', lastName: 'de Vries', accountType: 'personal', companyName: null };

  it('finds the customer of a session that still exists', async () => {
    db.session.findUnique.mockResolvedValue({ id: 's1', userId: 1, user: customer });
    expect(await service.findCustomerBySession('s1', 1)).toEqual(customer);
    expect(db.session.findUnique.mock.calls[0][0].where).toEqual({ id: 's1' });
  });

  it('returns null after logging out (no session) or when the session belongs to someone else', async () => {
    db.session.findUnique.mockResolvedValue(null);
    expect(await service.findCustomerBySession('s1', 1)).toBeNull();

    db.session.findUnique.mockResolvedValue({ id: 's1', userId: 2, user: customer });
    expect(await service.findCustomerBySession('s1', 1)).toBeNull();
  });

  it('logging out deletes the session', async () => {
    await service.logout('s1');
    expect(db.session.deleteMany).toHaveBeenCalledWith({ where: { id: 's1' } });
  });
});
