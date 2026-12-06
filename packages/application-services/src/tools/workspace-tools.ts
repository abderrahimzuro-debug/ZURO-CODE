import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  unlinkSync,
  writeFileSync
} from 'node:fs';
import path from 'node:path';
import {
  computeUnifiedDiff,
  type ScopedToolDefinition,
  type UnifiedDiffPreview,
  type WorkspaceFileContent,
  type WorkspaceFileNode,
  type WorkspaceSearchMatch
} from '@zuro-code/core';
import type { WorkspaceBoundaryGuard } from '../security/workspace-guard.ts';

const IGNORED_DIRECTORY_NAMES = new Set(['.git', 'node_modules', '.vite', 'dist', '.local-data']);
const MAX_READ_BYTES = 512 * 1024;
const MAX_SEARCH_FILE_BYTES = 256 * 1024;

function isLikelyBinaryBuffer(buf: Buffer): boolean {
  const sampleLen = Math.min(buf.length, 4096);
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) {
      return true;
    }
  }
  return false;
}

export interface PreparedFileMutation {
  toolName: 'create_file' | 'write_file' | 'edit_file' | 'delete_file';
  kind: 'file_write' | 'file_delete';
  relativePath: string;
  canonicalPath: string;
  diffPreview: UnifiedDiffPreview;
  summary: string;
  applyOnDisk: () => { verifiedExistsOnDisk: boolean; file: WorkspaceFileContent | null };
}

export const WORKSPACE_SCOPED_TOOL_DEFINITIONS: ReadonlyArray<ScopedToolDefinition> = [
  {
    name: 'list_files',
    description:
      'List files and directories inside the selected workspace (or a relative subdirectory). Read-only.',
    jsonSchema: {
      type: 'object',
      properties: {
        subpath: {
          type: 'string',
          description: 'Optional relative directory path within the workspace (defaults to ".").'
        }
      }
    }
  },
  {
    name: 'read_file',
    description: 'Read UTF-8 text content of an existing file inside the selected workspace. Read-only.',
    jsonSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative path to the file inside the workspace.'
        },
        start_line: {
          type: 'integer',
          description: 'Optional 1-based first line number.'
        },
        end_line: {
          type: 'integer',
          description: 'Optional 1-based inclusive last line number.'
        }
      },
      required: ['path']
    }
  },
  {
    name: 'search_files',
    description: 'Search text files inside the selected workspace for a literal substring. Read-only.',
    jsonSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Non-empty literal search query.'
        },
        subpath: {
          type: 'string',
          description: 'Optional relative subdirectory to narrow the search.'
        }
      },
      required: ['query']
    }
  },
  {
    name: 'create_file',
    description: 'Create a brand-new UTF-8 file inside the workspace. Fails if the file already exists.',
    jsonSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative path of the new file inside the workspace.'
        },
        content: {
          type: 'string',
          description: 'Full UTF-8 text content to write.'
        }
      },
      required: ['path', 'content']
    }
  },
  {
    name: 'write_file',
    description: 'Create or overwrite a UTF-8 file inside the workspace with full content.',
    jsonSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative path of the file inside the workspace.'
        },
        content: {
          type: 'string',
          description: 'Full UTF-8 text content to write.'
        }
      },
      required: ['path', 'content']
    }
  },
  {
    name: 'edit_file',
    description:
      'Replace an exact unique text snippet (old_text) with new_text in an existing workspace file.',
    jsonSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative path of the existing file inside the workspace.'
        },
        old_text: {
          type: 'string',
          description: 'Exact existing text to match once in the file.'
        },
        new_text: {
          type: 'string',
          description: 'Replacement text.'
        }
      },
      required: ['path', 'old_text', 'new_text']
    }
  },
  {
    name: 'delete_file',
    description: 'Delete an existing file inside the workspace. Always requires explicit user approval.',
    jsonSchema: {
      type: 'object',
      properties: {
        path: {
          type: 'string',
          description: 'Relative path of the file to delete.'
        }
      },
      required: ['path']
    }
  },
  {
    name: 'run_command',
    description:
      'Propose a non-privileged local command inside the workspace directory. Always requires explicit user approval before execution.',
    jsonSchema: {
      type: 'object',
      properties: {
        command: {
          type: 'string',
          description: 'Exact command line to execute.'
        },
        cwd: {
          type: 'string',
          description: 'Optional relative working directory within the workspace (defaults to ".").'
        }
      },
      required: ['command']
    }
  }
];

export class WorkspaceToolsService {
  readonly guard: WorkspaceBoundaryGuard;

  constructor(guard: WorkspaceBoundaryGuard) {
    this.guard = guard;
  }

  listWorkspaceTree(maxDepth = 5): WorkspaceFileNode[] {
    return this.walkTree(this.guard.canonicalRoot, 0, maxDepth);
  }

  private walkTree(dirCanonical: string, depth: number, maxDepth: number): WorkspaceFileNode[] {
    if (depth > maxDepth) {
      return [];
    }

    const entries = readdirSync(dirCanonical, { withFileTypes: true }).sort((a, b) => {
      if (a.isDirectory() && !b.isDirectory()) return -1;
      if (!a.isDirectory() && b.isDirectory()) return 1;
      return a.name.localeCompare(b.name);
    });

    const nodes: WorkspaceFileNode[] = [];
    for (const entry of entries) {
      if (IGNORED_DIRECTORY_NAMES.has(entry.name)) {
        continue;
      }
      const fullPath = path.join(dirCanonical, entry.name);
      let lst;
      try {
        lst = lstatSync(fullPath);
      } catch {
        continue;
      }
      if (lst.isSymbolicLink()) {
        // Never follow symlinks implicitly during workspace tree listing
        continue;
      }

      const relativePath = this.guard.toRelativePosix(fullPath);
      if (lst.isDirectory()) {
        nodes.push({
          name: entry.name,
          relativePath,
          kind: 'directory',
          sizeBytes: null,
          children: this.walkTree(fullPath, depth + 1, maxDepth)
        });
      } else if (lst.isFile()) {
        nodes.push({
          name: entry.name,
          relativePath,
          kind: 'file',
          sizeBytes: lst.size
        });
      }
    }

    return nodes;
  }

  listFlatRelativePaths(subpath = '.', maxEntries = 250): string[] {
    const startCanonical = this.guard.resolveSafePath(subpath);
    const st = statSync(startCanonical);
    if (!st.isDirectory()) {
      throw new Error(`"${subpath}" is not a directory.`);
    }

    const out: string[] = [];
    const visit = (dir: string): void => {
      if (out.length >= maxEntries) return;
      const items = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const item of items) {
        if (out.length >= maxEntries) break;
        if (IGNORED_DIRECTORY_NAMES.has(item.name)) continue;
        const full = path.join(dir, item.name);
        let lst;
        try {
          lst = lstatSync(full);
        } catch {
          continue;
        }
        if (lst.isSymbolicLink()) continue;
        const rel = this.guard.toRelativePosix(full);
        if (lst.isDirectory()) {
          out.push(`${rel}/`);
          visit(full);
        } else if (lst.isFile()) {
          out.push(rel);
        }
      }
    };

    visit(startCanonical);
    return out;
  }

  readFileContent(relativePath: string, startLine?: number, endLine?: number): WorkspaceFileContent {
    const canonical = this.guard.resolveSafePath(relativePath);
    const st = statSync(canonical);
    if (!st.isFile()) {
      throw new Error(`"${relativePath}" is not a regular file.`);
    }
    if (st.size > MAX_READ_BYTES) {
      throw new Error(`File "${relativePath}" (${st.size} bytes) exceeds 512 KB read cap.`);
    }

    const rawBuf = readFileSync(canonical);
    const relNormalized = this.guard.toRelativePosix(canonical);
    if (isLikelyBinaryBuffer(rawBuf)) {
      return {
        relativePath: relNormalized,
        content: '',
        sizeBytes: st.size,
        lineCount: 0,
        modifiedAtIso: st.mtime.toISOString(),
        isBinary: true
      };
    }

    const fullText = rawBuf.toString('utf8');
    const allLines = fullText.length === 0 ? [] : fullText.replace(/\r\n/g, '\n').split('\n');

    if (startLine !== undefined || endLine !== undefined) {
      const from = Math.max(1, startLine ?? 1);
      const to = Math.min(allLines.length, endLine ?? allLines.length);
      const sliced = allLines.slice(from - 1, to).join('\n');
      return {
        relativePath: relNormalized,
        content: sliced,
        sizeBytes: st.size,
        lineCount: allLines.length,
        modifiedAtIso: st.mtime.toISOString(),
        isBinary: false
      };
    }

    return {
      relativePath: relNormalized,
      content: fullText,
      sizeBytes: st.size,
      lineCount: allLines.length,
      modifiedAtIso: st.mtime.toISOString(),
      isBinary: false
    };
  }

  searchFiles(query: string, subpath = '.', maxResults = 60): WorkspaceSearchMatch[] {
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      return [];
    }

    const startCanonical = this.guard.resolveSafePath(subpath);
    const st = statSync(startCanonical);
    if (!st.isDirectory()) {
      throw new Error(`"${subpath}" is not a directory.`);
    }

    const matches: WorkspaceSearchMatch[] = [];
    const needleLower = trimmed.toLowerCase();

    const visit = (dir: string): void => {
      if (matches.length >= maxResults) return;
      const items = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
      for (const item of items) {
        if (matches.length >= maxResults) break;
        if (IGNORED_DIRECTORY_NAMES.has(item.name)) continue;
        const full = path.join(dir, item.name);
        let lst;
        try {
          lst = lstatSync(full);
        } catch {
          continue;
        }
        if (lst.isSymbolicLink()) continue;
        if (lst.isDirectory()) {
          visit(full);
        } else if (lst.isFile() && lst.size <= MAX_SEARCH_FILE_BYTES) {
          const buf = readFileSync(full);
          if (isLikelyBinaryBuffer(buf)) continue;
          const text = buf.toString('utf8');
          const lines = text.replace(/\r\n/g, '\n').split('\n');
          const rel = this.guard.toRelativePosix(full);
          for (let idx = 0; idx < lines.length; idx++) {
            const line = lines[idx]!;
            if (line.toLowerCase().includes(needleLower)) {
              matches.push({
                relativePath: rel,
                lineNumber: idx + 1,
                linePreview: line.slice(0, 240)
              });
              if (matches.length >= maxResults) break;
            }
          }
        }
      }
    };

    visit(startCanonical);
    return matches;
  }

  prepareCreateFile(relativePath: string, content: string): PreparedFileMutation {
    const canonical = this.guard.resolveSafePath(relativePath, { forbidGitInternals: true });
    if (canonical === this.guard.canonicalRoot) {
      throw new Error('Cannot overwrite workspace root directory as a file.');
    }
    if (existsSync(canonical)) {
      throw new Error(`File "${relativePath}" already exists. Use write_file or edit_file instead.`);
    }

    const relNormalized = this.guard.toRelativePosix(canonical);
    const diffPreview = computeUnifiedDiff(relNormalized, '', content, 'create');

    return {
      toolName: 'create_file',
      kind: 'file_write',
      relativePath: relNormalized,
      canonicalPath: canonical,
      diffPreview,
      summary: `Create file ${relNormalized} (+${diffPreview.additions} lines)`,
      applyOnDisk: () => {
        if (existsSync(canonical)) {
          throw new Error(`File "${relNormalized}" was created concurrently; aborting create_file.`);
        }
        mkdirSync(path.dirname(canonical), { recursive: true });
        // Re-verify parent inside workspace after mkdirSync
        this.guard.resolveSafePath(relNormalized, { forbidGitInternals: true });
        writeFileSync(canonical, content, 'utf8');
        const verified = existsSync(canonical) && statSync(canonical).isFile();
        if (!verified) {
          throw new Error(`Disk verification failed after writing "${relNormalized}".`);
        }
        return {
          verifiedExistsOnDisk: true,
          file: this.readFileContent(relNormalized)
        };
      }
    };
  }

  prepareWriteFile(relativePath: string, content: string): PreparedFileMutation {
    const canonical = this.guard.resolveSafePath(relativePath, { forbidGitInternals: true });
    if (canonical === this.guard.canonicalRoot) {
      throw new Error('Cannot write to workspace root directory as a file.');
    }

    let beforeContent = '';
    let existed = false;
    if (existsSync(canonical)) {
      const st = statSync(canonical);
      if (!st.isFile()) {
        throw new Error(`"${relativePath}" exists and is not a regular file.`);
      }
      existed = true;
      beforeContent = readFileSync(canonical, 'utf8');
    }

    const relNormalized = this.guard.toRelativePosix(canonical);
    const diffPreview = computeUnifiedDiff(
      relNormalized,
      beforeContent,
      content,
      existed ? 'modify' : 'create'
    );

    return {
      toolName: 'write_file',
      kind: 'file_write',
      relativePath: relNormalized,
      canonicalPath: canonical,
      diffPreview,
      summary: `${existed ? 'Modify' : 'Create'} ${relNormalized} (+${diffPreview.additions} / -${diffPreview.deletions})`,
      applyOnDisk: () => {
        mkdirSync(path.dirname(canonical), { recursive: true });
        this.guard.resolveSafePath(relNormalized, { forbidGitInternals: true });
        writeFileSync(canonical, content, 'utf8');
        const verified = existsSync(canonical) && statSync(canonical).isFile();
        if (!verified) {
          throw new Error(`Disk verification failed after writing "${relNormalized}".`);
        }
        return {
          verifiedExistsOnDisk: true,
          file: this.readFileContent(relNormalized)
        };
      }
    };
  }

  prepareEditFile(relativePath: string, oldText: string, newText: string): PreparedFileMutation {
    if (oldText.length === 0) {
      throw new Error('old_text in edit_file must be non-empty.');
    }
    const canonical = this.guard.resolveSafePath(relativePath, { forbidGitInternals: true });
    if (!existsSync(canonical) || !statSync(canonical).isFile()) {
      throw new Error(`File "${relativePath}" does not exist.`);
    }

    const currentContent = readFileSync(canonical, 'utf8');
    const firstIdx = currentContent.indexOf(oldText);
    if (firstIdx === -1) {
      throw new Error(`old_text was not found in "${relativePath}". Read the file first to get exact lines.`);
    }
    const secondIdx = currentContent.indexOf(oldText, firstIdx + oldText.length);
    if (secondIdx !== -1) {
      throw new Error(
        `old_text matched multiple locations in "${relativePath}". Include more surrounding context.`
      );
    }

    const updatedContent =
      currentContent.slice(0, firstIdx) + newText + currentContent.slice(firstIdx + oldText.length);
    const relNormalized = this.guard.toRelativePosix(canonical);
    const diffPreview = computeUnifiedDiff(relNormalized, currentContent, updatedContent, 'modify');

    return {
      toolName: 'edit_file',
      kind: 'file_write',
      relativePath: relNormalized,
      canonicalPath: canonical,
      diffPreview,
      summary: `Edit ${relNormalized} (+${diffPreview.additions} / -${diffPreview.deletions})`,
      applyOnDisk: () => {
        const latest = readFileSync(canonical, 'utf8');
        const latestFirst = latest.indexOf(oldText);
        if (latestFirst === -1 || latest.indexOf(oldText, latestFirst + oldText.length) !== -1) {
          throw new Error(`File "${relNormalized}" changed before approval could be applied; re-run edit.`);
        }
        const finalText = latest.slice(0, latestFirst) + newText + latest.slice(latestFirst + oldText.length);
        writeFileSync(canonical, finalText, 'utf8');
        const verified = existsSync(canonical) && statSync(canonical).isFile();
        if (!verified) {
          throw new Error(`Disk verification failed after editing "${relNormalized}".`);
        }
        return {
          verifiedExistsOnDisk: true,
          file: this.readFileContent(relNormalized)
        };
      }
    };
  }

  prepareDeleteFile(relativePath: string): PreparedFileMutation {
    const canonical = this.guard.resolveSafePath(relativePath, { forbidGitInternals: true });
    if (!existsSync(canonical)) {
      throw new Error(`File "${relativePath}" does not exist.`);
    }
    const st = statSync(canonical);
    if (!st.isFile()) {
      throw new Error(`"${relativePath}" is a directory; delete_file only deletes regular files.`);
    }

    const beforeBuf = readFileSync(canonical);
    const beforeText = isLikelyBinaryBuffer(beforeBuf) ? '[Binary file]' : beforeBuf.toString('utf8');
    const relNormalized = this.guard.toRelativePosix(canonical);
    const diffPreview = computeUnifiedDiff(relNormalized, beforeText, '', 'delete');

    return {
      toolName: 'delete_file',
      kind: 'file_delete',
      relativePath: relNormalized,
      canonicalPath: canonical,
      diffPreview,
      summary: `Delete file ${relNormalized} (-${diffPreview.deletions} lines)`,
      applyOnDisk: () => {
        if (existsSync(canonical)) {
          unlinkSync(canonical);
        }
        const stillExists = existsSync(canonical);
        if (stillExists) {
          throw new Error(`Disk verification failed: "${relNormalized}" still exists after unlink.`);
        }
        return {
          verifiedExistsOnDisk: false,
          file: null
        };
      }
    };
  }
}
