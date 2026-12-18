import bcrypt from 'bcryptjs';
import { desc, eq } from 'drizzle-orm';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { riders, users } from '../../db/schema.ts';
import { getJwtSecret } from '../config/runtimeConfig.ts';
import { AppError } from '../errors.ts';
import { type AuthRequest, requireRole, validate, verifyAuth } from '../middleware/auth.ts';

export const authRouter = Router();

const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});

const strongPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(100, 'Password is too long')
  .regex(/[A-Z]/, 'Password must include at least one uppercase letter')
  .regex(/[a-z]/, 'Password must include at least one lowercase letter')
  .regex(/[0-9]/, 'Password must include at least one number')
  .regex(/[^A-Za-z0-9]/, 'Password must include at least one special character (e.g. @, #, $, !)');

const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
  email: z.string().trim().email('Valid email is required'),
  password: strongPasswordSchema,
  role: z.enum(['admin', 'rider']).default('admin'),
});

authRouter.post('/register', verifyAuth, requireRole('admin'), validate(registerSchema), async (req, res, next) => {
  try {
    const { name, email, password, role } = req.body as z.infer<typeof registerSchema>;
    const normalizedEmail = email.toLowerCase();

    const [existing] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, normalizedEmail));

    if (existing) {
      throw new AppError(409, 'EMAIL_EXISTS', 'An account with this email already exists.');
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const created = await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({
          name,
          email: normalizedEmail,
          passwordHash,
          role,
        })
        .returning();

      let riderId: number | null = null;
      if (role === 'rider') {
        const lat = Number((21.1458 + (Math.random() - 0.5) * 0.03).toFixed(6));
        const lng = Number((79.0882 + (Math.random() - 0.5) * 0.03).toFixed(6));
        const [rider] = await tx
          .insert(riders)
          .values({
            userId: user.id,
            name: user.name,
            lat,
            lng,
            isOnline: true,
            totalDelivered: 0,
          })
          .returning();
        riderId = rider.id;
      }

      return { user, riderId };
    });

    const token = jwt.sign(
      { sub: created.user.id, role: created.user.role, riderId: created.riderId },
      getJwtSecret(),
      { expiresIn: '8h' },
    );

    res.status(201).json({
      token,
      user: {
        userId: created.user.id,
        name: created.user.name,
        email: created.user.email,
        role: created.user.role,
        riderId: created.riderId,
        authProvider: 'jwt',
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.post('/login', validate(loginSchema), async (req, res, next) => {
  try {
    const { email, password } = req.body as z.infer<typeof loginSchema>;
    const normalizedEmail = email.toLowerCase();

    const [user] = await db.select().from(users).where(eq(users.email, normalizedEmail));
    if (!user || !user.passwordHash) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    let riderId: number | null = null;
    if (user.role === 'rider') {
      const [rider] = await db
        .select({ id: riders.id })
        .from(riders)
        .where(eq(riders.userId, user.id));
      riderId = rider?.id ?? null;
    }

    const token = jwt.sign(
      { sub: user.id, role: user.role, riderId },
      getJwtSecret(),
      { expiresIn: '8h' },
    );

    res.json({
      token,
      user: {
        userId: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        riderId,
        authProvider: 'jwt',
      },
    });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/accounts', verifyAuth, requireRole('admin'), async (_req, res, next) => {
  try {
    const list = await db
      .select({
        id: users.id,
        name: users.name,
        email: users.email,
        role: users.role,
        hasGoogle: users.uid,
        createdAt: users.createdAt,
      })
      .from(users)
      .orderBy(desc(users.createdAt));

    res.json({
      accounts: list.map((u) => ({
        id: u.id,
        name: u.name,
        email: u.email,
        role: u.role,
        provider: u.hasGoogle ? 'google' : 'password',
        createdAt: u.createdAt.toISOString(),
      })),
    });
  } catch (err) {
    next(err);
  }
});

authRouter.get('/me', verifyAuth, (req: AuthRequest, res) => {
  res.json({ user: req.user });
});
