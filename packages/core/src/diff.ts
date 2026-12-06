export type DiffOperation = 'create' | 'modify' | 'delete';

export interface DiffLineEntry {
  kind: 'context' | 'add' | 'remove';
  oldLineNumber: number | null;
  newLineNumber: number | null;
  content: string;
}

export interface UnifiedDiffPreview {
  filePath: string;
  operation: DiffOperation;
  additions: number;
  deletions: number;
  unifiedPatch: string;
  lines: ReadonlyArray<DiffLineEntry>;
}

function splitTextLines(text: string): string[] {
  if (text.length === 0) {
    return [];
  }
  const normalized = text.replace(/\r\n/g, '\n');
  const raw = normalized.split('\n');
  if (raw.length > 0 && raw[raw.length - 1] === '') {
    raw.pop();
  }
  return raw;
}

/**
 * Deterministic portable unified diff computation for changes review and agent tool previews.
 * Falls back to line-block replacement if total matrix cells exceed 250,000 to avoid O(N*M) spikes.
 */
export function computeUnifiedDiff(
  filePath: string,
  beforeContent: string,
  afterContent: string,
  operation: DiffOperation
): UnifiedDiffPreview {
  const beforeLines = splitTextLines(beforeContent);
  const afterLines = splitTextLines(afterContent);

  const n = beforeLines.length;
  const m = afterLines.length;
  const entries: DiffLineEntry[] = [];

  if (n * m <= 250_000) {
    const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (beforeLines[i] === afterLines[j]) {
          dp[i]![j] = (dp[i + 1]![j + 1] ?? 0) + 1;
        } else {
          const down = dp[i + 1]![j] ?? 0;
          const right = dp[i]![j + 1] ?? 0;
          dp[i]![j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (beforeLines[i] === afterLines[j]) {
        entries.push({
          kind: 'context',
          oldLineNumber: i + 1,
          newLineNumber: j + 1,
          content: beforeLines[i]!
        });
        i++;
        j++;
      } else if ((dp[i + 1]![j] ?? 0) >= (dp[i]![j + 1] ?? 0)) {
        entries.push({
          kind: 'remove',
          oldLineNumber: i + 1,
          newLineNumber: null,
          content: beforeLines[i]!
        });
        i++;
      } else {
        entries.push({
          kind: 'add',
          oldLineNumber: null,
          newLineNumber: j + 1,
          content: afterLines[j]!
        });
        j++;
      }
    }
    while (i < n) {
      entries.push({
        kind: 'remove',
        oldLineNumber: i + 1,
        newLineNumber: null,
        content: beforeLines[i]!
      });
      i++;
    }
    while (j < m) {
      entries.push({
        kind: 'add',
        oldLineNumber: null,
        newLineNumber: j + 1,
        content: afterLines[j]!
      });
      j++;
    }
  } else {
    for (let i = 0; i < n; i++) {
      entries.push({
        kind: 'remove',
        oldLineNumber: i + 1,
        newLineNumber: null,
        content: beforeLines[i]!
      });
    }
    for (let j = 0; j < m; j++) {
      entries.push({
        kind: 'add',
        oldLineNumber: null,
        newLineNumber: j + 1,
        content: afterLines[j]!
      });
    }
  }

  let additions = 0;
  let deletions = 0;
  for (const line of entries) {
    if (line.kind === 'add') additions++;
    if (line.kind === 'remove') deletions++;
  }

  const fromHeader = operation === 'create' ? '/dev/null' : `a/${filePath}`;
  const toHeader = operation === 'delete' ? '/dev/null' : `b/${filePath}`;
  const headerLines = [
    `--- ${fromHeader}`,
    `+++ ${toHeader}`,
    `@@ -${n === 0 ? 0 : 1},${n} +${m === 0 ? 0 : 1},${m} @@`
  ];

  const bodyLines = entries.map((entry) => {
    const prefix = entry.kind === 'add' ? '+' : entry.kind === 'remove' ? '-' : ' ';
    return `${prefix}${entry.content}`;
  });

  return {
    filePath,
    operation,
    additions,
    deletions,
    unifiedPatch: [...headerLines, ...bodyLines].join('\n'),
    lines: entries
  };
}
