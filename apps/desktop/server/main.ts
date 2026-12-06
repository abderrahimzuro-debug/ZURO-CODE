import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ZuroRuntimeService } from '@zuro-code/application-services';
import { createApiMiddleware } from './api-handler.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../../..');
const distDir = path.resolve(__dirname, '../dist');

const dataDir = process.env.ZURO_DATA_DIR
  ? path.resolve(process.env.ZURO_DATA_DIR)
  : path.join(repoRoot, '.local-data');

const port = Number.parseInt(process.env.PORT ?? '4173', 10);
const host = process.env.HOST ?? '0.0.0.0';

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon'
};

const runtimeOpts: ConstructorParameters<typeof ZuroRuntimeService>[0] = { dataDir };
if (process.env.ZURO_DEFAULT_BROWSE_DIR) {
  runtimeOpts.defaultBrowseDir = process.env.ZURO_DEFAULT_BROWSE_DIR;
}
if (process.env.ZURO_GEMINI_BASE_URL) {
  runtimeOpts.geminiBaseUrl = process.env.ZURO_GEMINI_BASE_URL;
}
if (process.env.ZURO_GROQ_BASE_URL) {
  runtimeOpts.groqBaseUrl = process.env.ZURO_GROQ_BASE_URL;
}

const runtime = new ZuroRuntimeService(runtimeOpts);
const apiMiddleware = createApiMiddleware(runtime);

const server = createServer((req, res) => {
  apiMiddleware(req, res, () => {
    if (!existsSync(distDir)) {
      res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Frontend build not found. Run `npm run build` first or use `npm run dev`.');
      return;
    }

    const parsedUrl = new URL(req.url ?? '/', 'http://localhost');
    const relAsset = decodeURIComponent(parsedUrl.pathname).replace(/^\/+/, '') || 'index.html';
    const candidate = path.resolve(distDir, relAsset);

    const fileToServe =
      (candidate === distDir || candidate.startsWith(`${distDir}${path.sep}`)) &&
      existsSync(candidate) &&
      statSync(candidate).isFile()
        ? candidate
        : path.join(distDir, 'index.html');

    const ext = path.extname(fileToServe).toLowerCase();
    const mime = MIME_BY_EXT[ext] ?? 'application/octet-stream';
    const content = readFileSync(fileToServe);
    res.writeHead(200, { 'Content-Type': mime });
    res.end(content);
  });
});

server.listen(port, host, () => {
  process.stdout.write(`ZURO CODE Phase 1A runtime listening on http://${host}:${port} (dataDir: ${dataDir})\n`);
});

function shutdown(): void {
  runtime.close();
  server.closeAllConnections();
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
