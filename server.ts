import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {GeminiClientManager} from './src/ai/GeminiClient.ts';
import {createRateLimiter} from './src/api/middleware/security.ts';
import {adminRouter} from './src/api/routes/admin.ts';
import {aiRouter} from './src/api/routes/ai.ts';
import {pricesRouter} from './src/api/routes/prices.ts';
import {systemRouter} from './src/api/routes/system.ts';
import {closeDatabase, getDatabase} from './src/database/Database.ts';
import {HistoryService} from './src/services/HistoryService.ts';
import {InspectionService} from './src/services/InspectionService.ts';
import {PriceService} from './src/services/PriceService.ts';

const PORT = 3000;

async function startServer() {
  // Initialize SQLite database before routes start
  getDatabase();

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({limit: '256kb'}));

  // Basic security headers (no X-Frame-Options so AI Studio iframe preview works seamlessly)
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const publicApiLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    maxRequests: 120,
    keyPrefix: 'api-global',
  });

  app.use('/api', publicApiLimiter);
  app.use('/api/prices', pricesRouter);
  app.use('/api/ai', aiRouter);
  app.use('/api/system', systemRouter);
  app.use('/api/admin', adminRouter);

  // API 404 handler (never leak stack traces)
  app.use('/api', (_req, res) => {
    res.status(404).json({ok: false, error: 'مسیر API یافت نشد.'});
  });

  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: {server: httpServer},
        hmr: process.env.DISABLE_HMR === 'true' ? false : true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  const server = httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`NerkhNama server running on http://0.0.0.0:${PORT}`);
  });

  // Startup initialization: verify Gemini model, fetch initial real prices, sync daily history, start schedulers
  void (async () => {
    await GeminiClientManager.verifyModelAvailability();
    await PriceService.refreshPrices('startup');
    await HistoryService.syncProviderDailyHistoryIfStale(true);
    PriceService.startScheduler();
    InspectionService.startScheduler(async () => {
      const fetchRes = await PriceService.refreshPrices('scheduler', {skipAutoAi: true});
      return {
        lastSuccessfulFetchAt: PriceService.lastSuccessfulFetchAt,
        lastAttemptAt: PriceService.lastAttemptAt,
        lastError: PriceService.lastError,
        insertedCount: fetchRes.insertedCount,
        skippedDuplicateCount: fetchRes.skippedDuplicateCount,
        auxiliaryQuotes: PriceService.getLatestAuxiliaryQuotes(),
      };
    });
  })();

  const shutdown = () => {
    PriceService.stopScheduler();
    InspectionService.stopScheduler();
    closeDatabase();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start NerkhNama server:', err);
  process.exit(1);
});
