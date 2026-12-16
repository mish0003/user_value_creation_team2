import jwt from 'jsonwebtoken';

// The login token (US-WS-02): a JWT signed with JWT_SECRET (HS256) that expires after JWT_EXPIRES_IN (default 7 days).
// sub = the user id, account_type = personal | business, jti = the id of the row in the sessions table.

export interface TokenClaims {
  sub: number;
  account_type: string;
  jti: string;
}

export type TokenProblem = 'TokenMissingOrInvalid' | 'TokenExpired';

const ACCOUNT_TYPES = ['personal', 'business'];

function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET is not set. Copy .env.example to .env.');
  }
  return secret;
}

// Signs a new token and returns it with the moment it expires
export function signToken(userId: number, accountType: string, sessionId: string): { token: string; expiresAt: Date } {
  const expiresIn = process.env.JWT_EXPIRES_IN || '7d';
  const token = jwt.sign({ account_type: accountType }, getJwtSecret(), {
    algorithm: 'HS256',
    subject: String(userId),
    jwtid: sessionId,
    expiresIn,
  } as jwt.SignOptions);

  const { exp } = jwt.decode(token) as jwt.JwtPayload;
  return { token, expiresAt: new Date(exp! * 1000) };
}

// The token from "Authorization: Bearer <token>", or null when there is none
export function bearerTokenOf(authorizationHeader: string | undefined): string | null {
  if (!authorizationHeader || !authorizationHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authorizationHeader.slice('Bearer '.length).trim();
  return token === '' ? null : token;
}

// Checks the token from the Authorization header. Returns its claims, or why it cannot be used.
// ignoreExpiration is only for logging out: an expired token may still end its own session.
export function readToken(
  authorizationHeader: string | undefined,
  { ignoreExpiration = false } = {},
): { claims: TokenClaims } | { problem: TokenProblem } {
  const token = bearerTokenOf(authorizationHeader);
  if (!token) {
    return { problem: 'TokenMissingOrInvalid' };
  }

  let payload: jwt.JwtPayload;
  try {
    payload = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'], ignoreExpiration }) as jwt.JwtPayload;
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      return { problem: 'TokenExpired' };
    }
    return { problem: 'TokenMissingOrInvalid' };
  }

  const userId = Number(payload.sub);
  const accountType = payload.account_type;
  const sessionId = payload.jti;
  if (!Number.isInteger(userId) || userId < 1 || !ACCOUNT_TYPES.includes(accountType) || typeof sessionId !== 'string') {
    return { problem: 'TokenMissingOrInvalid' };
  }
  return { claims: { sub: userId, account_type: accountType, jti: sessionId } };
}
