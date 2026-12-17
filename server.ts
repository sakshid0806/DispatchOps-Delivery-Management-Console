import 'dotenv/config';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import http from 'node:http';
import path from 'node:path';
import { Server as SocketIOServer } from 'socket.io';
import { createServer as createViteServer } from 'vite';
import { sql } from 'drizzle-orm';
import { db, pool } from './src/db/index.ts';
import { simRuntimeState } from './src/server/config/runtimeConfig.ts';
import { errorHandler, resolveUserFromToken, verifyAuth } from './src/server/middleware/auth.ts';
import { setSocketServer } from './src/server/realtime/socketHub.ts';
import { authRouter } from './src/server/routes/authRoutes.ts';
import { ordersRouter } from './src/server/routes/ordersRoutes.ts';
import { ridersRouter } from './src/server/routes/ridersRoutes.ts';
import {
  reportsRouter,
  simRouter,
  statsRouter,
  storesRouter,
} from './src/server/routes/statsAndSimRoutes.ts';
import { assignPendingOrders } from './src/server/services/assignmentService.ts';
import { runAutoCancelPass } from './src/server/services/autoCancelJob.ts';
import { runSimulationTick } from './src/server/services/simulationEngine.ts';

const PORT = Number(process.env['PORT'] || 3000);
const isProduction = process.env['NODE_ENV'] === 'production';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  const allowedOrigin = process.env['CORS_ORIGIN'] || process.env['APP_URL'];
  app.use(
    helmet({
      contentSecurityPolicy: false,
    }),
  );
  app.use(
    cors({
      origin: allowedOrigin ? [allowedOrigin, 'http://localhost:3000'] : true,
      credentials: true,
    }),
  );
  app.use(express.json());

  // Health check endpoint (lazy DB check only when hit, never on boot)
  app.get('/api/health', async (_req, res) => {
    try {
      await db.execute(sql`SELECT 1`);
      res.json({ ok: true, status: 'healthy', serverTime: new Date().toISOString() });
    } catch {
      res.status(503).json({
        error: { code: 'DB_UNAVAILABLE', message: 'Database connection unavailable.' },
      });
    }
  });

  // Public login route
  app.use('/api/auth', authRouter);

  // Protected API routes
  app.get('/api/me', verifyAuth, (req: any, res) => {
    res.json({ user: req.user });
  });
  app.use('/api/stores', verifyAuth, storesRouter);
  app.use('/api/orders', verifyAuth, ordersRouter);
  app.use('/api/riders', verifyAuth, ridersRouter);
  app.use('/api/stats', verifyAuth, statsRouter);
  app.use('/api/reports', verifyAuth, reportsRouter);
  app.use('/api/sim', verifyAuth, simRouter);

  // Centralized error handler for /api/*
  app.use('/api', errorHandler);

  const httpServer = http.createServer(app);

  // Socket.IO server with authenticated rooms ("admins" or "rider:<id>")
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: allowedOrigin ? [allowedOrigin, 'http://localhost:3000'] : true,
      credentials: true,
    },
  });

  io.use(async (socket, next) => {
    try {
      const token =
        (socket.handshake.auth?.['token'] as string | undefined) ||
        (socket.handshake.headers.authorization?.replace(/^Bearer\s+/i, '') ?? '');
      if (!token) {
        next(new Error('Unauthorized'));
        return;
      }
      const user = await resolveUserFromToken(token);
      socket.data.user = user;
      next();
    } catch {
      next(new Error('Unauthorized'));
    }
  });

  io.on('connection', (socket) => {
    const user = socket.data.user;
    if (!user) {
      socket.disconnect();
      return;
    }

    if (user.role === 'admin') {
      socket.join('admins');
      socket.emit('sim:state', simRuntimeState);
    } else if (user.role === 'rider' && user.riderId) {
      socket.join(`rider:${user.riderId}`);
    }
  });

  setSocketServer(io);

  // Frontend serving: Vite middleware in development, dist/ in production
  if (!isProduction) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // Background operational engines (server-authoritative)
  const simTimer = setInterval(() => {
    void runSimulationTick();
  }, simRuntimeState.simTickMs);

  const autoCancelTimer = setInterval(() => {
    void runAutoCancelPass();
  }, 5000);

  const assignRetryTimer = setInterval(() => {
    void assignPendingOrders();
  }, 3000);

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`DispatchOps server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = async () => {
    clearInterval(simTimer);
    clearInterval(autoCancelTimer);
    clearInterval(assignRetryTimer);
    io.close();
    httpServer.close();
    await pool.end();
    process.exit(0);
  };

  process.on('SIGTERM', () => void shutdown());
  process.on('SIGINT', () => void shutdown());
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
