import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceBoundaryError, ZuroRuntimeService } from './index.ts';

function listenEphemeral(server: Server): Promise<{ port: number; baseUrl: string }> {
  return new Promise((resolve, reject) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        reject(new Error('Failed to bind test HTTP server.'));
        return;
      }
      resolve({ port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
}

async function pollUntil<T>(
  check: () => Promise<T | null> | T | null,
  timeoutMs = 4000
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await check();
    if (val !== null) {
      return val;
    }
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('Timed out waiting for condition.');
}

describe('Phase 1A ZuroRuntimeService — Real Filesystem, BYOK, Agent Loop & Approvals', () => {
  const tempRoots: string[] = [];

  function makeTempDir(prefix: string): string {
    const dir = mkdtempSync(path.join(os.tmpdir(), prefix));
    tempRoots.push(dir);
    return dir;
  }

  afterEach(() => {
    while (tempRoots.length > 0) {
      const dir = tempRoots.pop()!;
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('enforces a genuinely empty first-run experience and zero fabricated state across restarts', async () => {
    const dataDir = makeTempDir('zuro-p1a-empty-');
    const runtime1 = new ZuroRuntimeService({ dataDir });

    const initial = await runtime1.getBootstrapState();
    expect(initial.recentWorkspaces).toHaveLength(0);
    expect(initial.activeWorkspace).toBeNull();
    expect(initial.workspaceFiles).toHaveLength(0);
    expect(initial.conversations).toHaveLength(0);
    expect(initial.messages).toHaveLength(0);
    expect(initial.tasks).toHaveLength(0);
    expect(initial.pendingApprovals).toHaveLength(0);
    expect(initial.providers.gemini.status).toBe('NOT_CONFIGURED');
    expect(initial.providers.gemini.hasSessionKey).toBe(false);
    expect(initial.providers.groq.status).toBe('NOT_CONFIGURED');
    expect(initial.providers.groq.hasSessionKey).toBe(false);

    runtime1.close();

    // Restart runtime against the same SQLite directory
    const runtime2 = new ZuroRuntimeService({ dataDir });
    const afterRestart = await runtime2.getBootstrapState();
    expect(afterRestart.recentWorkspaces).toHaveLength(0);
    expect(afterRestart.activeWorkspace).toBeNull();
    expect(afterRestart.conversations).toHaveLength(0);
    runtime2.close();
  });

  it('enforces workspace boundaries, blocks symlink/traversal escapes, and executes real file operations', async () => {
    const dataDir = makeTempDir('zuro-p1a-fs-data-');
    const projectsRoot = makeTempDir('zuro-p1a-projects-');
    const outsideDir = makeTempDir('zuro-p1a-outside-');
    writeFileSync(path.join(outsideDir, 'secret.txt'), 'OUTSIDE_SECRET', 'utf8');

    const runtime = new ZuroRuntimeService({ dataDir, defaultBrowseDir: projectsRoot });

    // Create project creates real directory on disk only when called
    const created = await runtime.createProject(projectsRoot, 'demo-calc');
    expect(existsSync(created.workspace.rootPath)).toBe(true);
    expect(created.files).toHaveLength(0);

    // Block path traversal outside workspace
    await expect(
      runtime.createWorkspaceFile(created.workspace.id, '../escaped.txt', 'bad')
    ).rejects.toThrow(WorkspaceBoundaryError);

    // Block symlink escaping workspace
    const symlinkPath = path.join(created.workspace.rootPath, 'evil-link.txt');
    symlinkSync(path.join(outsideDir, 'secret.txt'), symlinkPath);
    await expect(
      runtime.readWorkspaceFile(created.workspace.id, 'evil-link.txt')
    ).rejects.toThrow(WorkspaceBoundaryError);

    // Real create, read, save, search, and delete on disk
    const fileRes = await runtime.createWorkspaceFile(
      created.workspace.id,
      'src/math.ts',
      'export function add(a: number, b: number): number {\n  return a + b;\n}\n'
    );
    expect(existsSync(path.join(created.workspace.rootPath, 'src/math.ts'))).toBe(true);
    expect(fileRes.diff.additions).toBe(3);

    const searchMatches = await runtime.searchWorkspaceFiles(created.workspace.id, 'function add');
    expect(searchMatches).toHaveLength(1);
    expect(searchMatches[0]?.relativePath).toBe('src/math.ts');

    await runtime.deleteWorkspaceFile(created.workspace.id, 'src/math.ts');
    expect(existsSync(path.join(created.workspace.rootPath, 'src/math.ts'))).toBe(false);

    runtime.close();
  });

  it('keeps API keys exclusively in process RAM, never marks staged keys CONNECTED, and scrubs errors/SQLite', async () => {
    const dataDir = makeTempDir('zuro-p1a-vault-');
    const fakeKey = 'AIzaSyTestEphemeralKey9876543210abcdef';

    const mockServer = createServer((req, res) => {
      if (req.headers['x-goog-api-key'] === fakeKey) {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: {
              code: 401,
              message: `API key not valid: ${fakeKey}`
            }
          })
        );
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          modelVersion: 'gemini-2.5-flash-001',
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'READY' }] } }],
          usageMetadata: { promptTokenCount: 6, candidatesTokenCount: 1, totalTokenCount: 7 }
        })
      );
    });
    const { baseUrl } = await listenEphemeral(mockServer);

    try {
      const runtime = new ZuroRuntimeService({
        dataDir,
        geminiBaseUrl: `${baseUrl}/v1beta`,
        groqBaseUrl: 'http://127.0.0.1:1/unreachable'
      });

      // Entering/staging a key MUST NOT automatically mark provider CONNECTED
      const afterStage = await runtime.stageProviderKey('gemini', fakeKey);
      expect(afterStage.hasSessionKey).toBe(true);
      expect(afterStage.status).toBe('NOT_CONFIGURED');

      // HTTP 401 sets ERROR and redacts echoed key
      const failedValidation = await runtime.validateProviderConnection('gemini');
      expect(failedValidation.status).toBe('ERROR');
      expect(failedValidation.lastErrorMessage).toContain('[REDACTED_SECRET]');
      expect(failedValidation.lastErrorMessage).not.toContain(fakeKey);

      // Valid key sets CONNECTED only after real HTTP 200
      const validKey = 'AIzaSyValidSessionKey1234567890zzzzzz';
      await runtime.stageProviderKey('gemini', validKey);
      expect((await runtime.getBootstrapState()).providers.gemini.status).toBe('NOT_CONFIGURED');

      const okValidation = await runtime.validateProviderConnection('gemini');
      expect(okValidation.status).toBe('CONNECTED');
      expect(okValidation.lastValidatedModel).toBe('gemini-2.5-flash-001');

      // Unreachable host sets UNAVAILABLE
      await runtime.stageProviderKey('groq', 'gsk_UnreachableHostKey1234567890abcd');
      const groqState = await runtime.validateProviderConnection('groq');
      expect(groqState.status).toBe('UNAVAILABLE');

      runtime.close();

      // Verify zero secret bytes exist anywhere in SQLite file on disk
      const sqliteBytes = readFileSync(path.join(dataDir, 'zuro-phase1a.sqlite'), 'utf8');
      expect(sqliteBytes).not.toContain(fakeKey);
      expect(sqliteBytes).not.toContain(validKey);

      // Restarting runtime clears process-memory keys
      const restarted = new ZuroRuntimeService({ dataDir });
      const bootAfterRestart = await restarted.getBootstrapState();
      expect(bootAfterRestart.providers.gemini.hasSessionKey).toBe(false);
      expect(bootAfterRestart.providers.gemini.status).toBe('NOT_CONFIGURED');
      restarted.close();
    } finally {
      await closeServer(mockServer);
    }
  });

  it('executes the complete multi-turn agent loop with structured tool calls, diff approvals, disk writes, and restart persistence', async () => {
    const dataDir = makeTempDir('zuro-p1a-e2e-data-');
    const projectsRoot = makeTempDir('zuro-p1a-e2e-proj-');

    let groqTurn = 0;
    const groqServer = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(chunk as Buffer);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        tools?: Array<{ function: { name: string } }>;
        messages: Array<{ role: string; content: string | null }>;
      };

      // Confirm structured tools were sent to provider
      expect(body.tools?.some((t) => t.function.name === 'create_file')).toBe(true);
      expect(body.tools?.some((t) => t.function.name === 'edit_file')).toBe(true);

      groqTurn++;
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'x-ratelimit-remaining-requests': '149'
      });

      if (groqTurn === 1) {
        res.end(
          JSON.stringify({
            model: 'llama-3.3-70b-versatile',
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  content: 'I will create src/greeter.ts first.',
                  tool_calls: [
                    {
                      id: 'call_create_1',
                      function: {
                        name: 'create_file',
                        arguments: JSON.stringify({
                          path: 'src/greeter.ts',
                          content: 'export function greet(name: string): string {\n  return `Hello, ${name}`;\n}\n'
                        })
                      }
                    }
                  ]
                }
              }
            ],
            usage: { prompt_tokens: 120, completion_tokens: 35, total_tokens: 155 }
          })
        );
        return;
      }

      if (groqTurn === 2) {
        res.end(
          JSON.stringify({
            model: 'llama-3.3-70b-versatile',
            choices: [
              {
                finish_reason: 'tool_calls',
                message: {
                  content: 'Now updating punctuation in src/greeter.ts.',
                  tool_calls: [
                    {
                      id: 'call_edit_2',
                      function: {
                        name: 'edit_file',
                        arguments: JSON.stringify({
                          path: 'src/greeter.ts',
                          old_text: 'return `Hello, ${name}`;',
                          new_text: 'return `Hello, ${name}!`;'
                        })
                      }
                    }
                  ]
                }
              }
            ],
            usage: { prompt_tokens: 180, completion_tokens: 40, total_tokens: 220 }
          })
        );
        return;
      }

      res.end(
        JSON.stringify({
          model: 'llama-3.3-70b-versatile',
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: 'Created and updated src/greeter.ts successfully.'
              }
            }
          ],
          usage: { prompt_tokens: 220, completion_tokens: 14, total_tokens: 234 }
        })
      );
    });

    const { baseUrl } = await listenEphemeral(groqServer);

    try {
      const runtime = new ZuroRuntimeService({
        dataDir,
        groqBaseUrl: `${baseUrl}/openai/v1`
      });

      // Step 2–4: Create real empty project and verify 0 files & 0 conversations
      const { workspace, files: initialFiles } = await runtime.createProject(
        projectsRoot,
        'greeter-service'
      );
      expect(initialFiles).toHaveLength(0);
      expect((await runtime.getBootstrapState()).conversations).toHaveLength(0);

      // Step 5–7: Stage key, acknowledge privacy, validate -> CONNECTED
      await runtime.stageProviderKey('groq', 'gsk_TestLiveFlowKey1234567890abcdef');
      await runtime.setProviderPreferences('groq', { privacyAcknowledged: true });

      // Step 8: Start actual coding task with default ask_always approval policy
      const started = await runtime.startAgentTask({
        workspaceId: workspace.id,
        prompt: 'Create src/greeter.ts and refine its greeting punctuation.',
        providerId: 'groq',
        modelId: 'llama-3.3-70b-versatile',
        reasoningLevel: 'auto',
        fileWriteMode: 'ask_always'
      });

      // Step 9–10: Wait for create_file approval request & verify file does NOT exist before approval
      const createApproval = await pollUntil(async () => {
        const snap = await runtime.getBootstrapState(started.conversationId);
        return snap.pendingApprovals.find((a) => a.status === 'pending' && a.toolName === 'create_file') ?? null;
      });
      const targetDiskPath = path.join(workspace.rootPath, 'src/greeter.ts');
      expect(existsSync(targetDiskPath)).toBe(false);
      expect(createApproval.diffPreview?.operation).toBe('create');
      expect(createApproval.diffPreview?.additions).toBe(3);

      // Step 11–12: Approve create_file and wait for edit_file approval
      await runtime.resolveApproval(createApproval.id, 'approved');

      const editApproval = await pollUntil(async () => {
        const snap = await runtime.getBootstrapState(started.conversationId);
        return snap.pendingApprovals.find((a) => a.status === 'pending' && a.toolName === 'edit_file') ?? null;
      });

      // Verify created file already exists on disk before second edit is approved
      expect(existsSync(targetDiskPath)).toBe(true);
      expect(readFileSync(targetDiskPath, 'utf8')).toContain('return `Hello, ${name}`;');
      expect(editApproval.diffPreview?.operation).toBe('modify');

      // Step 14–15: Approve edit_file and wait for final completion
      await runtime.resolveApproval(editApproval.id, 'approved');
      const finalTask = await runtime.waitForTaskIdle(started.task.id);

      expect(finalTask?.status).toBe('completed');
      expect(finalTask?.finalResponse).toContain('src/greeter.ts');
      expect(readFileSync(targetDiskPath, 'utf8')).toContain('return `Hello, ${name}!`;');

      // Step 13: Read file through editor API
      const editorContent = await runtime.readWorkspaceFile(workspace.id, 'src/greeter.ts');
      expect(editorContent.content).toContain('Hello, ${name}!');

      runtime.close();

      // Step 16: Restart runtime -> verify only the real workspace & 1 real conversation exist, zero fake records
      const restarted = new ZuroRuntimeService({ dataDir });
      const postRestart = await restarted.getBootstrapState();
      expect(postRestart.recentWorkspaces).toHaveLength(1);
      expect(postRestart.recentWorkspaces[0]?.name).toBe('greeter-service');
      expect(postRestart.conversations).toHaveLength(1);
      expect(postRestart.messages.some((m) => m.role === 'assistant')).toBe(true);
      expect(postRestart.providers.groq.status).toBe('NOT_CONFIGURED');
      restarted.close();
    } finally {
      await closeServer(groqServer);
    }
  });

  it('requires explicit approval for commands, blocks sudo, and scrubs secrets from child process env', async () => {
    const dataDir = makeTempDir('zuro-p1a-cmd-data-');
    const projectsRoot = makeTempDir('zuro-p1a-cmd-proj-');
    const runtime = new ZuroRuntimeService({ dataDir });

    const { workspace } = await runtime.createProject(projectsRoot, 'cmd-workspace');
    const secretVal = 'gsk_SuperSecretSessionToken1234567890';
    process.env.ZURO_TEST_LEAK_ENV = secretVal;
    await runtime.stageProviderKey('groq', secretVal);

    try {
      // Block privileged sudo commands
      await expect(
        runtime.requestCommandExecution(workspace.id, 'sudo ls', '.')
      ).rejects.toThrow(/sudo/i);

      // Propose safe command -> stays awaiting_approval until explicitly approved
      const { approval, execution } = await runtime.requestCommandExecution(
        workspace.id,
        'node -e "process.stdout.write(String(process.env.ZURO_TEST_LEAK_ENV ?? \'CLEAN_ENV\'))"',
        '.'
      );
      expect(execution.status).toBe('awaiting_approval');

      await runtime.resolveApproval(approval.id, 'approved');

      const completed = await pollUntil(async () => {
        const snap = await runtime.getBootstrapState();
        const found = snap.commandExecutions.find((c) => c.id === execution.id);
        return found && (found.status === 'completed' || found.status === 'failed') ? found : null;
      });

      expect(completed.status).toBe('completed');
      expect(completed.exitCode).toBe(0);
      expect(completed.stdout).toBe('CLEAN_ENV');
      expect(completed.stdout).not.toContain(secretVal);
    } finally {
      delete process.env.ZURO_TEST_LEAK_ENV;
      runtime.close();
    }
  });

  it('supports Gemini structured functionCall/functionResponse with thoughtSignature, allow_for_task writes, mandatory delete_file approval, and task cancellation', async () => {
    const dataDir = makeTempDir('zuro-p1a-gemini-data-');
    const projectsRoot = makeTempDir('zuro-p1a-gemini-proj-');

    let geminiTurn = 0;
    const geminiServer = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(chunk as Buffer);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
        tools?: Array<{ functionDeclarations: Array<{ name: string }> }>;
        contents: Array<{ role: string; parts: Array<Record<string, unknown>> }>;
      };

      expect(
        body.tools?.[0]?.functionDeclarations.some((fn) => fn.name === 'delete_file')
      ).toBe(true);

      geminiTurn++;
      res.writeHead(200, { 'Content-Type': 'application/json' });

      if (geminiTurn === 1) {
        res.end(
          JSON.stringify({
            modelVersion: 'gemini-2.5-flash',
            candidates: [
              {
                finishReason: 'STOP',
                content: {
                  parts: [
                    {
                      functionCall: {
                        name: 'create_file',
                        args: { path: 'temp-note.txt', content: 'temporary\n' }
                      },
                      thoughtSignature: 'sig-turn-1'
                    }
                  ]
                }
              }
            ],
            usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 15, totalTokenCount: 65 }
          })
        );
        return;
      }

      // Verify thoughtSignature was echoed back on model turn in multi-turn history
      const prevModelTurn = body.contents.find((c) => c.role === 'model');
      expect(prevModelTurn?.parts[0]?.thoughtSignature).toBe('sig-turn-1');

      if (geminiTurn === 2) {
        res.end(
          JSON.stringify({
            modelVersion: 'gemini-2.5-flash',
            candidates: [
              {
                finishReason: 'STOP',
                content: {
                  parts: [
                    {
                      functionCall: {
                        name: 'delete_file',
                        args: { path: 'temp-note.txt' }
                      }
                    }
                  ]
                }
              }
            ]
          })
        );
        return;
      }

      res.end(
        JSON.stringify({
          modelVersion: 'gemini-2.5-flash',
          candidates: [
            {
              finishReason: 'STOP',
              content: { parts: [{ text: 'Created and deleted temp-note.txt.' }] }
            }
          ]
        })
      );
    });

    const { baseUrl } = await listenEphemeral(geminiServer);

    try {
      const runtime = new ZuroRuntimeService({
        dataDir,
        geminiBaseUrl: `${baseUrl}/v1beta`
      });

      const { workspace } = await runtime.createProject(projectsRoot, 'gemini-ws');
      await runtime.stageProviderKey('gemini', 'AIzaSyGeminiLoopTestKey1234567890abc');
      await runtime.setProviderPreferences('gemini', { privacyAcknowledged: true });

      // Start with allow_for_task: create_file runs automatically, but delete_file MUST pause for explicit approval!
      const started = await runtime.startAgentTask({
        workspaceId: workspace.id,
        prompt: 'Create temp-note.txt then delete it.',
        providerId: 'gemini',
        modelId: 'gemini-2.5-flash',
        reasoningLevel: 'medium',
        fileWriteMode: 'allow_for_task'
      });

      const deleteApproval = await pollUntil(async () => {
        const snap = await runtime.getBootstrapState(started.conversationId);
        return snap.pendingApprovals.find((a) => a.status === 'pending' && a.toolName === 'delete_file') ?? null;
      });

      const notePath = path.join(workspace.rootPath, 'temp-note.txt');
      // File was auto-created under allow_for_task, and is still on disk awaiting delete approval
      expect(existsSync(notePath)).toBe(true);

      // Test user cancellation while awaiting approval -> file stays intact!
      const cancelled = await runtime.cancelAgentTask(started.task.id);
      expect(cancelled.status).toBe('cancelled');
      expect(existsSync(notePath)).toBe(true);

      runtime.close();
    } finally {
      await closeServer(geminiServer);
    }
  });
});
