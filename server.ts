import fs from 'fs';
import http from 'http';
import path from 'path';
import express from 'express';
import type { Request, Response } from 'express';
import {
  app,
  FIREBASE_DATABASE_ID,
  FIREBASE_PROJECT_ID,
  ensureGovernoratesLoaded,
  ensureSessionSecret,
} from './app.ts';

const PORT = 3000;

async function startServer() {
  // ─── Vite Dev Middleware or Static Prod Serving ───────────────────────
  const distPath = path.resolve(process.cwd(), 'dist');
  const distIndexPath = path.resolve(distPath, 'index.html');
  const lifecycle = (process.env.npm_lifecycle_event || '').trim().toLowerCase();
  const isProdMode =
    process.env.NODE_ENV === 'production' ||
    lifecycle === 'start' ||
    lifecycle === 'preview';

  const mountStaticDist = () => {
    app.use(
      express.static(distPath, {
        maxAge: '1y',
        immutable: true,
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (
            filePath.includes(`${path.sep}assets${path.sep}`) ||
            /\.(?:js|css|woff2?|png|jpe?g|webp|svg|ico)$/i.test(filePath)
          ) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=3600');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.sendFile(distIndexPath, (err) => {
        if (err && !res.headersSent) {
          res.status(404).json({ error: 'ملفات الواجهة المبنية غير موجودة. يرجى تشغيل npm run build.' });
        }
      });
    });
  };

  if (!isProdMode) {
    try {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } catch (viteErr) {
      if (fs.existsSync(distIndexPath)) {
        console.warn(
          'Vite middleware unavailable, falling back to built dist/:',
          viteErr instanceof Error ? viteErr.message : String(viteErr)
        );
        mountStaticDist();
      } else {
        throw viteErr;
      }
    }
  } else {
    mountStaticDist();
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Kallah-Iraq Sales App server listening on http://0.0.0.0:${PORT} (Firebase project: ${FIREBASE_PROJECT_ID}, database: ${FIREBASE_DATABASE_ID})`
    );
    // Warm session secret & governorates asynchronously after port is open
    void ensureSessionSecret();
    void ensureGovernoratesLoaded(false).catch((err) => {
      console.warn(
        'Unable to preload governorates on startup (will retry on requests):',
        err instanceof Error ? err.message : String(err)
      );
    });
  });

  // In Cloud Run / production deployments, process.env.PORT (e.g. 8080) may be used directly
  // without an outer nginx proxy; bind it gracefully if free while ignoring EADDRINUSE.
  if (isProdMode && process.env.PORT) {
    const envPort = Number(process.env.PORT);
    if (Number.isInteger(envPort) && envPort > 0 && envPort !== PORT) {
      const secondaryServer = http.createServer(app);
      secondaryServer.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code !== 'EADDRINUSE') {
          console.warn(`Secondary production listener error on port ${envPort}:`, err.message);
        }
      });
      secondaryServer.listen(envPort, '0.0.0.0', () => {
        console.log(`Kallah-Iraq Sales App also listening on http://0.0.0.0:${envPort}`);
      });
    }
  }
}

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled Promise Rejection:', reason instanceof Error ? reason.message : String(reason));
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught Exception:', err instanceof Error ? err.message : String(err));
});

startServer().catch((err) => {
  console.error('Fatal error starting server:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
