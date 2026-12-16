import { randomUUID } from 'node:crypto';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../lib/errors.js';
import { hashPassword, verifyPassword, PASSWORD_HASH_FOR_UNKNOWN_EMAIL } from '../lib/password.js';
import { companyNameFor, normaliseEmail, type AccountType } from '../lib/accounts.js';
import { signToken } from '../lib/token.js';
import type { Customer } from '../types/index.js';

// What the registration form sends (US-WS-01)
export interface RegisterInput {
  first_name: string;
  last_name: string;
  email: string;
  password: string;
  account_type: AccountType;
  company_name?: string | null;
  // Optional address (US-WS-01); empty fields are stored as null
  street?: string | null;
  house_number?: string | null;
  postal_code?: string | null;
  city?: string | null;
  country?: string | null;
}

export interface LoginResult {
  customer: Customer;
  token: string;
  expiresAt: Date;
}

// One message for every failed login, so it never reveals whether the email address or the password was wrong (US-WS-02)
export const INVALID_CREDENTIALS_MESSAGE = 'Email or password is incorrect.';

const customerFields = {
  id: true, email: true, firstName: true, lastName: true, accountType: true, companyName: true,
  street: true, houseNumber: true, postalCode: true, city: true, country: true,
} as const;

// Prisma's error code for a UNIQUE constraint, here users.email
function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';
}

export class AuthService {
  // US-WS-01: a new personal (B2C) or business (B2B) account. The customer is logged in straight away.
  async register(input: RegisterInput): Promise<LoginResult> {
    let companyName: string | null;
    try {
      companyName = companyNameFor(input.account_type, input.company_name);
    } catch {
      throw new AppError(400, 'VALIDATION_ERROR', 'Please enter the name of your company.', [
        { field: 'company_name', message: 'Please enter the name of your company.' },
      ]);
    }

    const email = normaliseEmail(input.email);
    const duplicate = new AppError(409, 'DUPLICATE', 'There is already an account with this email address. Please log in.', [
      { field: 'email', message: 'There is already an account with this email address.' },
    ]);

    if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
      throw duplicate;
    }

    let customer: Customer;
    try {
      customer = await prisma.user.create({
        data: {
          email,
          passwordHash: await hashPassword(input.password),
          firstName: input.first_name,
          lastName: input.last_name,
          accountType: input.account_type,
          companyName,
          street: input.street ?? null,
          houseNumber: input.house_number ?? null,
          postalCode: input.postal_code ?? null,
          city: input.city ?? null,
          country: input.country ?? null,
        },
        select: customerFields,
      });
    } catch (error) {
      // Two registrations with the same email at the same moment: the UNIQUE index stops the second one
      if (isUniqueViolation(error)) throw duplicate;
      throw error;
    }

    return this.startSession(customer);
  }

  // US-WS-02: checks email address and password and returns a signed JWT
  async login(email: string, password: string): Promise<LoginResult> {
    const user = await prisma.user.findUnique({
      where: { email: normaliseEmail(email) },
      select: { ...customerFields, passwordHash: true },
    });

    // An unknown email address is still compared against a hash, so it takes as long as a wrong password
    const passwordIsCorrect = await verifyPassword(password, user?.passwordHash ?? PASSWORD_HASH_FOR_UNKNOWN_EMAIL);
    if (!user || !passwordIsCorrect) {
      throw new AppError(401, 'INVALID_CREDENTIALS', INVALID_CREDENTIALS_MESSAGE);
    }

    const { passwordHash: _passwordHash, ...customer } = user;
    return this.startSession(customer);
  }

  // US-WS-02: log out. The session row is deleted, so the token stops working at once. Logging out twice is not an error.
  async logout(sessionId: string): Promise<void> {
    await prisma.session.deleteMany({ where: { id: sessionId } });
  }

  // The customer of a valid JWT, or null when its session was logged out (or belongs to someone else)
  async findCustomerBySession(sessionId: string, userId: number): Promise<Customer | null> {
    const session = await prisma.session.findUnique({
      where: { id: sessionId },
      include: { user: { select: customerFields } },
    });
    if (!session || session.userId !== userId) {
      return null;
    }
    return session.user;
  }

  // A JWT per login, with a session row so the login can be ended by logging out.
  // Expired sessions of this customer are removed at the same time, so the table does not keep growing.
  private async startSession(customer: Customer): Promise<LoginResult> {
    const sessionId = randomUUID();
    const { token, expiresAt } = signToken(customer.id, customer.accountType, sessionId);
    await prisma.session.deleteMany({ where: { userId: customer.id, expiresAt: { lt: new Date() } } });
    await prisma.session.create({ data: { id: sessionId, userId: customer.id, expiresAt } });
    return { customer, token, expiresAt };
  }
}

export const authService = new AuthService();
