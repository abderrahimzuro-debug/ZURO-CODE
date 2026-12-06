import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ProviderId, StartAgentTaskInput } from '@zuro-code/core';
import type { ZuroRuntimeService } from '@zuro-code/application-services';

const MAX_BODY_BYTES = 2 * 1024 * 1024;

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;

    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error('Request body exceeds 2 MB limit.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      try {
        const parsed: unknown = JSON.parse(raw);
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          resolve(parsed as Record<string, unknown>);
        } else {
          resolve({});
        }
      } catch {
        reject(new Error('Malformed JSON request body.'));
      }
    });

    req.on('error', reject);
  });
}

function assertProviderId(raw: string): ProviderId {
  if (raw === 'gemini' || raw === 'groq') {
    return raw;
  }
  throw new Error(`Unsupported provider "${raw}".`);
}

export function createApiMiddleware(
  runtime: ZuroRuntimeService
): (req: IncomingMessage, res: ServerResponse, next?: () => void) => void {
  return (req, res, next) => {
    const rawUrl = req.url ?? '/';
    if (!rawUrl.startsWith('/api/')) {
      if (next) {
        next();
      } else {
        sendJson(res, 404, { error: 'Not found' });
      }
      return;
    }

    void (async () => {
      try {
        const parsedUrl = new URL(rawUrl, 'http://localhost');
        const pathname = parsedUrl.pathname;
        const method = (req.method ?? 'GET').toUpperCase();

        if (method === 'GET' && pathname === '/api/bootstrap') {
          const convId = parsedUrl.searchParams.get('conversationId');
          const snapshot = await runtime.getBootstrapState(convId);
          sendJson(res, 200, snapshot);
          return;
        }

        if (method === 'PATCH' && pathname === '/api/settings') {
          const body = await readJsonBody(req);
          const updated = await runtime.updateSettings(body);
          sendJson(res, 200, updated);
          return;
        }

        if (method === 'GET' && pathname === '/api/fs/browse') {
          const dir = parsedUrl.searchParams.get('path') ?? undefined;
          const listing = await runtime.browseDirectories(dir);
          sendJson(res, 200, listing);
          return;
        }

        if (method === 'POST' && pathname === '/api/workspaces/open') {
          const body = await readJsonBody(req);
          const result = await runtime.openWorkspace(String(body.folderPath ?? ''));
          sendJson(res, 200, result);
          return;
        }

        if (method === 'POST' && pathname === '/api/workspaces/create') {
          const body = await readJsonBody(req);
          const result = await runtime.createProject(
            String(body.parentDirPath ?? ''),
            String(body.folderName ?? '')
          );
          sendJson(res, 200, result);
          return;
        }

        const wsFilesMatch = /^\/api\/workspaces\/([^/]+)\/files$/.exec(pathname);
        if (wsFilesMatch && method === 'GET') {
          const wsId = decodeURIComponent(wsFilesMatch[1]!);
          const files = await runtime.listWorkspaceFiles(wsId);
          sendJson(res, 200, files);
          return;
        }

        const wsFileMatch = /^\/api\/workspaces\/([^/]+)\/file$/.exec(pathname);
        if (wsFileMatch) {
          const wsId = decodeURIComponent(wsFileMatch[1]!);
          if (method === 'GET') {
            const relPath = parsedUrl.searchParams.get('path') ?? '';
            const content = await runtime.readWorkspaceFile(wsId, relPath);
            sendJson(res, 200, content);
            return;
          }
          if (method === 'PUT') {
            const body = await readJsonBody(req);
            const saved = await runtime.saveWorkspaceFile(
              wsId,
              String(body.relativePath ?? ''),
              String(body.content ?? '')
            );
            sendJson(res, 200, saved);
            return;
          }
          if (method === 'POST') {
            const body = await readJsonBody(req);
            const created = await runtime.createWorkspaceFile(
              wsId,
              String(body.relativePath ?? ''),
              String(body.content ?? '')
            );
            sendJson(res, 200, created);
            return;
          }
          if (method === 'DELETE') {
            const relPath = parsedUrl.searchParams.get('path') ?? '';
            const deleted = await runtime.deleteWorkspaceFile(wsId, relPath);
            sendJson(res, 200, deleted);
            return;
          }
        }

        const wsSearchMatch = /^\/api\/workspaces\/([^/]+)\/search$/.exec(pathname);
        if (wsSearchMatch && method === 'GET') {
          const wsId = decodeURIComponent(wsSearchMatch[1]!);
          const q = parsedUrl.searchParams.get('q') ?? '';
          const matches = await runtime.searchWorkspaceFiles(wsId, q);
          sendJson(res, 200, matches);
          return;
        }

        const provKeyMatch = /^\/api\/providers\/([^/]+)\/key$/.exec(pathname);
        if (provKeyMatch) {
          const providerId = assertProviderId(decodeURIComponent(provKeyMatch[1]!));
          if (method === 'POST') {
            const body = await readJsonBody(req);
            const state = await runtime.stageProviderKey(providerId, String(body.rawApiKey ?? ''));
            sendJson(res, 200, state);
            return;
          }
          if (method === 'DELETE') {
            const state = await runtime.clearProviderKey(providerId);
            sendJson(res, 200, state);
            return;
          }
        }

        const provPrefMatch = /^\/api\/providers\/([^/]+)\/preferences$/.exec(pathname);
        if (provPrefMatch && method === 'PATCH') {
          const providerId = assertProviderId(decodeURIComponent(provPrefMatch[1]!));
          const body = await readJsonBody(req);
          const prefs: { privacyAcknowledged?: boolean; selectedModelId?: string } = {};
          if (typeof body.privacyAcknowledged === 'boolean') {
            prefs.privacyAcknowledged = body.privacyAcknowledged;
          }
          if (typeof body.selectedModelId === 'string') {
            prefs.selectedModelId = body.selectedModelId;
          }
          const state = await runtime.setProviderPreferences(providerId, prefs);
          sendJson(res, 200, state);
          return;
        }

        const provValidateMatch = /^\/api\/providers\/([^/]+)\/validate$/.exec(pathname);
        if (provValidateMatch && method === 'POST') {
          const providerId = assertProviderId(decodeURIComponent(provValidateMatch[1]!));
          const body = await readJsonBody(req);
          const modelId = typeof body.modelId === 'string' ? body.modelId : undefined;
          const state = await runtime.validateProviderConnection(providerId, modelId);
          sendJson(res, 200, state);
          return;
        }

        if (method === 'POST' && pathname === '/api/tasks') {
          const body = await readJsonBody(req);
          const input: StartAgentTaskInput = {
            workspaceId: String(body.workspaceId ?? ''),
            conversationId: typeof body.conversationId === 'string' ? body.conversationId : null,
            prompt: String(body.prompt ?? ''),
            providerId: assertProviderId(String(body.providerId ?? '')),
            modelId: String(body.modelId ?? ''),
            reasoningLevel:
              (body.reasoningLevel as StartAgentTaskInput['reasoningLevel'] | undefined) ?? 'auto',
            fileWriteMode: body.fileWriteMode === 'allow_for_task' ? 'allow_for_task' : 'ask_always'
          };
          const started = await runtime.startAgentTask(input);
          sendJson(res, 200, started);
          return;
        }

        const cancelTaskMatch = /^\/api\/tasks\/([^/]+)\/cancel$/.exec(pathname);
        if (cancelTaskMatch && method === 'POST') {
          const taskId = decodeURIComponent(cancelTaskMatch[1]!);
          const updated = await runtime.cancelAgentTask(taskId);
          sendJson(res, 200, updated);
          return;
        }

        const resolveApprovalMatch = /^\/api\/approvals\/([^/]+)\/resolve$/.exec(pathname);
        if (resolveApprovalMatch && method === 'POST') {
          const approvalId = decodeURIComponent(resolveApprovalMatch[1]!);
          const body = await readJsonBody(req);
          const decision = body.decision === 'approved' ? 'approved' : 'rejected';
          const resolved = await runtime.resolveApproval(approvalId, decision);
          sendJson(res, 200, resolved);
          return;
        }

        if (method === 'POST' && pathname === '/api/commands') {
          const body = await readJsonBody(req);
          const relativeCwd = typeof body.relativeCwd === 'string' ? body.relativeCwd : '.';
          const requested = await runtime.requestCommandExecution(
            String(body.workspaceId ?? ''),
            String(body.command ?? ''),
            relativeCwd
          );
          sendJson(res, 200, requested);
          return;
        }

        const cancelCmdMatch = /^\/api\/commands\/([^/]+)\/cancel$/.exec(pathname);
        if (cancelCmdMatch && method === 'POST') {
          const executionId = decodeURIComponent(cancelCmdMatch[1]!);
          const cancelled = await runtime.cancelCommandExecution(executionId);
          sendJson(res, 200, cancelled);
          return;
        }

        sendJson(res, 404, { error: `Unknown API endpoint: ${method} ${pathname}` });
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        const safeMsg = runtime.redactor.redactText(rawMsg);
        sendJson(res, 400, { error: safeMsg });
      }
    })();
  };
}
