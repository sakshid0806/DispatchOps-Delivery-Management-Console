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
