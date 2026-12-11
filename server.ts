import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createApp, logSafeError } from './src/server/app.ts';
import { validateServerEnvConfig } from './src/utils/serverSecurity.ts';
import { TenantDataStore } from './src/utils/tenantEngine.ts';
import { JsonFileTenantPersistence } from './src/utils/tenantPersistence.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const runtimeConfig = validateServerEnvConfig(process.env);
  const PORT = runtimeConfig.port;

  const dataFile = process.env.EDUYIELD_DATA_FILE || path.join(__dirname, '.data', 'eduyield-tenants.json');
  const persistence = new JsonFileTenantPersistence(dataFile);
  const store = new TenantDataStore(persistence);
  const app = createApp({ store });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    if (!fs.existsSync(path.join(distPath, 'index.html'))) {
      throw new Error('Production build missing in dist/index.html. Run `npm run build` before starting.');
    }
    app.use(express.static(distPath));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(
      JSON.stringify({
        level: 'info',
        event: 'server_started',
        port: PORT,
        environment: process.env.NODE_ENV || 'development',
        aiEnabled: runtimeConfig.aiEnabled,
        paymentWebhooksEnabled: runtimeConfig.paymentWebhooksEnabled,
        superAdminConfigured: runtimeConfig.superAdminConfigured,
      }),
    );
  });

  const shutdown = (signal: string) => {
    console.log(JSON.stringify({ level: 'info', event: 'server_shutdown', signal }));
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

startServer().catch((err) => {
  logSafeError('server_startup', err);
  process.exit(1);
});
