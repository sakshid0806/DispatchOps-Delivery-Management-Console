import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { ZodTypeAny } from 'zod';
import { eq } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import { riders, users, type UserRole } from '../../db/schema.ts';
export async function resolveUserFromToken(token: string): Promise<AuthenticatedUser> {
  const decoded = jwt.verify(token, getJwtSecret()) as JwtPayloadShape;
  const userId = Number(decoded.sub);
  if (!Number.isFinite(userId)) throw new Error('Invalid token');

  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) throw new Error('User not found');

  let riderId: number | null = null;
  if (user.role === 'rider') {
    const [rider] = await db.select({ id: riders.id }).from(riders).where(eq(riders.userId, user.id));
    riderId = rider?.id ?? null;
  }

  return { userId: user.id, email: user.email, name: user.name, role: user.role, riderId, authProvider: 'jwt' };
}
import { getJwtSecret } from '../config/runtimeConfig.ts';
import { AppError } from '../errors.ts';

export interface AuthenticatedUser {
  userId: number;
  email: string;
  name: string;
  role: UserRole;
  riderId: number | null;
  authProvider: 'jwt' | 'firebase';
}

export interface AuthRequest extends Request {
  user?: AuthenticatedUser;
}

interface JwtPayloadShape {
  sub: number | string;
  role: UserRole;
  riderId: number | null;
}

export async function resolveUserFromToken(token: string): Promise<AuthenticatedUser> {
  // 1. Try server-signed JWT first
  try {
    const decoded = jwt.verify(token, getJwtSecret()) as JwtPayloadShape;
    const userId = Number(decoded.sub);
    if (!Number.isFinite(userId)) {
      throw new Error('Invalid sub');
    }

    const [user] = await db.select().from(users).where(eq(users.id, userId));
    if (!user) {
      throw new Error('User not found');
    }

    let riderId: number | null = null;
    if (user.role === 'rider') {
      const [rider] = await db.select({ id: riders.id }).from(riders).where(eq(riders.userId, user.id));
      riderId = rider?.id ?? null;
    }

    return {
      userId: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      riderId,
      authProvider: 'jwt',
    };
  } catch {
    // 2. Fall back to Firebase ID token verification
    const decodedFirebase = await adminAuth.verifyIdToken(token);
    const uid = decodedFirebase.uid;
    const email = decodedFirebase.email ?? `${uid}@firebase.local`;
    const displayName = decodedFirebase.name || email.split('@')[0] || 'Operations Lead';

    // Atomic upsert synced by Firebase UID
    const [upserted] = await db
      .insert(users)
      .values({
        uid,
        email,
        name: displayName,
        role: 'admin',
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email, name: displayName },
      })
      .returning();

    let riderId: number | null = null;
    if (upserted.role === 'rider') {
      const [rider] = await db
        .select({ id: riders.id })
        .from(riders)
        .where(eq(riders.userId, upserted.id));
      riderId = rider?.id ?? null;
    }

    return {
      userId: upserted.id,
      email: upserted.email,
      name: upserted.name,
      role: upserted.role,
      riderId,
      authProvider: 'firebase',
    };
  }
}

export async function verifyAuth(
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is required.'));
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    next(new AppError(401, 'UNAUTHORIZED', 'Authentication token is empty.'));
    return;
  }

  try {
    req.user = await resolveUserFromToken(token);
    next();
  } catch {
    next(new AppError(401, 'INVALID_TOKEN', 'Invalid or expired authentication token.'));
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthRequest, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new AppError(401, 'UNAUTHORIZED', 'Authentication required.'));
      return;
    }

    if (!allowedRoles.includes(req.user.role)) {
      next(
        new AppError(
          403,
          'FORBIDDEN',
          `Access denied. Required role: ${allowedRoles.join(' or ')}.`,
        ),
      );
      return;
    }

    next();
  };
}

export function validate(schema: ZodTypeAny) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      const firstIssue = parsed.error.issues[0];
      const msg = firstIssue
        ? `${firstIssue.path.join('.') || 'input'}: ${firstIssue.message}`
        : 'Invalid request payload.';
      next(new AppError(400, 'VALIDATION_ERROR', msg));
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: {
        code: err.code,
        message: err.message,
      },
    });
    return;
  }

  console.error('Unhandled server error:', err);
  res.status(500).json({
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected error occurred.',
    },
  });
}
