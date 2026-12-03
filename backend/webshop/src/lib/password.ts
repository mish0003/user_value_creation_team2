import bcrypt from 'bcryptjs';

// Passwords are never stored as plain text (US-WS-02): only a bcrypt hash with cost 10.
const BCRYPT_ROUNDS = 10;

export const MIN_PASSWORD_LENGTH = 8;

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_ROUNDS);
}

// True when the password matches the stored hash. A value that is not a bcrypt hash (e.g. an old seed value) never matches.
export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  try {
    return await bcrypt.compare(password, storedHash);
  } catch {
    return false;
  }
}

// Compared against when the email address is unknown, so the answer time does not reveal which addresses are registered
export const PASSWORD_HASH_FOR_UNKNOWN_EMAIL = bcrypt.hashSync('not-a-real-password', BCRYPT_ROUNDS);
