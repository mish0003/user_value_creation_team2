import { afterEach, describe, expect, it, vi } from 'vitest';
import jwt from 'jsonwebtoken';
import { bearerTokenOf, readToken, signToken } from '../src/lib/token.js';

// vitest.config.ts sets JWT_SECRET=test-secret
afterEach(() => {
  vi.useRealTimers();
  delete process.env.JWT_EXPIRES_IN;
});

describe('signToken (US-WS-02)', () => {
  it('signs a HS256 JWT with the user id, account type and session id', () => {
    const { token } = signToken(7, 'business', 'session-1');
    const decoded = jwt.verify(token, 'test-secret', { algorithms: ['HS256'] }) as jwt.JwtPayload;
    expect(decoded).toMatchObject({ sub: '7', account_type: 'business', jti: 'session-1' });
  });

  it('expires after 7 days by default', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'));
    expect(signToken(7, 'personal', 's').expiresAt.toISOString()).toBe('2026-12-10T10:00:00.000Z');
  });

  it('follows JWT_EXPIRES_IN', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'));
    process.env.JWT_EXPIRES_IN = '1h';
    expect(signToken(7, 'personal', 's').expiresAt.toISOString()).toBe('2026-12-03T11:00:00.000Z');
  });
});

describe('readToken (US-WS-02)', () => {
  it('returns the claims of a valid token', () => {
    const { token } = signToken(7, 'personal', 'session-1');
    expect(readToken(`Bearer ${token}`)).toEqual({ claims: { sub: 7, account_type: 'personal', jti: 'session-1' } });
  });

  it('refuses a missing header, another scheme, or an empty token', () => {
    for (const header of [undefined, '', 'Basic abc', 'Bearer ', 'Bearer    ']) {
      expect(readToken(header)).toEqual({ problem: 'TokenMissingOrInvalid' });
    }
  });

  it('refuses a token signed with another secret or changed afterwards', () => {
    const forged = jwt.sign({ account_type: 'personal' }, 'other-secret', { subject: '7', jwtid: 's' });
    expect(readToken(`Bearer ${forged}`)).toEqual({ problem: 'TokenMissingOrInvalid' });

    const { token } = signToken(7, 'personal', 's');
    expect(readToken(`Bearer ${token}x`)).toEqual({ problem: 'TokenMissingOrInvalid' });
  });

  it('refuses an unsigned token (alg none)', () => {
    const unsigned = jwt.sign({ account_type: 'personal', sub: '7', jti: 's' }, '', { algorithm: 'none' } as jwt.SignOptions);
    expect(readToken(`Bearer ${unsigned}`)).toEqual({ problem: 'TokenMissingOrInvalid' });
  });

  it('refuses a token without user id, account type or session id', () => {
    const noSession = jwt.sign({ account_type: 'personal' }, 'test-secret', { subject: '7' });
    const badType = jwt.sign({ account_type: 'admin' }, 'test-secret', { subject: '7', jwtid: 's' });
    const noUser = jwt.sign({ account_type: 'personal' }, 'test-secret', { jwtid: 's' });
    for (const token of [noSession, badType, noUser]) {
      expect(readToken(`Bearer ${token}`)).toEqual({ problem: 'TokenMissingOrInvalid' });
    }
  });

  it('tells an expired token apart, so the customer is asked to log in again', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T10:00:00Z'));
    const { token } = signToken(7, 'personal', 's');
    vi.setSystemTime(new Date('2026-12-10T10:00:01Z'));

    expect(readToken(`Bearer ${token}`)).toEqual({ problem: 'TokenExpired' });
    // Logging out may still end the session of an expired token
    expect(readToken(`Bearer ${token}`, { ignoreExpiration: true })).toEqual({ claims: { sub: 7, account_type: 'personal', jti: 's' } });
  });
});

describe('bearerTokenOf', () => {
  it('reads the token after "Bearer "', () => {
    expect(bearerTokenOf('Bearer abc.def')).toBe('abc.def');
    expect(bearerTokenOf('bearer abc')).toBeNull();
  });
});
