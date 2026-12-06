import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { ZuroRuntimeService } from '@zuro-code/application-services';
import { createApiMiddleware } from './server/api-handler.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');

function zuroLocalHostPlugin(): Plugin {
  let runtime: ZuroRuntimeService | null = null;

  return {
    name: 'zuro-local-host-runtime',
    configureServer(server) {
      const dataDir = process.env.ZURO_DATA_DIR
        ? path.resolve(process.env.ZURO_DATA_DIR)
        : path.join(repoRoot, '.local-data');

      const opts: ConstructorParameters<typeof ZuroRuntimeService>[0] = { dataDir };
      if (process.env.ZURO_DEFAULT_BROWSE_DIR) {
        opts.defaultBrowseDir = process.env.ZURO_DEFAULT_BROWSE_DIR;
      }
      if (process.env.ZURO_GEMINI_BASE_URL) {
        opts.geminiBaseUrl = process.env.ZURO_GEMINI_BASE_URL;
      }
      if (process.env.ZURO_GROQ_BASE_URL) {
        opts.groqBaseUrl = process.env.ZURO_GROQ_BASE_URL;
      }

      runtime = new ZuroRuntimeService(opts);
      const middleware = createApiMiddleware(runtime);
      server.middlewares.use((req, res, next) => {
        middleware(req, res, next);
      });

      server.httpServer?.once('close', () => {
        runtime?.close();
        runtime = null;
      });
    }
  };
}

export default defineConfig({
  plugins: [react(), zuroLocalHostPlugin()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true
  },
  preview: {
    host: '0.0.0.0',
    port: 4173,
    allowedHosts: true
  }
});
