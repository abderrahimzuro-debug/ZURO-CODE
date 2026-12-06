export interface WorkspaceRecord {
  id: string;
  name: string;
  rootPath: string;
  openedAtIso: string;
  gitBranch: string | null;
}

export interface DirectoryBrowserEntry {
  name: string;
  fullPath: string;
}

export interface DirectoryBrowseResult {
  currentPath: string;
  parentPath: string | null;
  directories: ReadonlyArray<DirectoryBrowserEntry>;
}

export interface WorkspaceFileNode {
  name: string;
  relativePath: string;
  kind: 'file' | 'directory';
  sizeBytes: number | null;
  children?: ReadonlyArray<WorkspaceFileNode>;
}

export interface WorkspaceFileContent {
  relativePath: string;
  content: string;
  sizeBytes: number;
  lineCount: number;
  modifiedAtIso: string;
  isBinary: boolean;
}

export interface WorkspaceSearchMatch {
  relativePath: string;
  lineNumber: number;
  linePreview: string;
}
