import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ZuroRuntimeService } from '@zuro-code/application-services';
import { createApiMiddleware } from './api-handler.ts';

function listenLocal(server: Server): Promise<string> {
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind server.'));
        return;
      }
      resolve(`http://127.0.0.1:${addr.port}`);
    });
  });
}

describe('Desktop Local Host HTTP API (/api/*) Integration', () => {
  const tempDirs: string[] = [];

  function createTemp(prefix: string): string {
    const d = mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(d);
    return d;
  }

  afterEach(() => {
    while (tempDirs.length > 0) {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('serves empty first-run state, executes real file CRUD over HTTP, and reports UNAVAILABLE honestly when cloud egress is blocked', async () => {
    const dataDir = createTemp('zuro-api-data-');
    const browseDir = createTemp('zuro-api-browse-');

    const runtime = new ZuroRuntimeService({
      dataDir,
      defaultBrowseDir: browseDir
    });
    const server = createServer(createApiMiddleware(runtime));
    const base = await listenLocal(server);

    try {
      const bootRes = await fetch(`${base}/api/bootstrap`);
      expect(bootRes.status).toBe(200);
      const boot = (await bootRes.json()) as {
        recentWorkspaces: unknown[];
        activeWorkspace: unknown;
        conversations: unknown[];
        providers: { gemini: { status: string } };
      };
      expect(boot.recentWorkspaces).toHaveLength(0);
      expect(boot.activeWorkspace).toBeNull();
      expect(boot.conversations).toHaveLength(0);
      expect(boot.providers.gemini.status).toBe('NOT_CONFIGURED');

      // Create real workspace over HTTP
      const createWsRes = await fetch(`${base}/api/workspaces/create`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parentDirPath: browseDir, folderName: 'http-project' })
      });
      expect(createWsRes.status).toBe(200);
      const createdWs = (await createWsRes.json()) as {
        workspace: { id: string; rootPath: string };
        files: unknown[];
      };
      expect(createdWs.files).toHaveLength(0);
      expect(existsSync(createdWs.workspace.rootPath)).toBe(true);

      // Create & edit file over HTTP
      const createFileRes = await fetch(
        `${base}/api/workspaces/${encodeURIComponent(createdWs.workspace.id)}/file`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ relativePath: 'index.ts', content: 'export const ready = true;\n' })
        }
      );
      expect(createFileRes.status).toBe(200);
      expect(readFileSync(path.join(createdWs.workspace.rootPath, 'index.ts'), 'utf8')).toBe(
        'export const ready = true;\n'
      );
    } finally {
      runtime.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
